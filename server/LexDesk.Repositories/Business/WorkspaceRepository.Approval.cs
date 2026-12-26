using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Configuration;
using Npgsql;

namespace LexDesk.Repositories.Business;

internal sealed partial class WorkspaceRepository
{
    private static readonly JsonSerializerOptions ApprovalJson = new(JsonSerializerDefaults.Web);

    public async Task<SubmissionPlan?> PreviewAsync(Guid firm, Func<WorkspaceSnapshot, JsonObject> apply, CancellationToken ct)
    {
        await using var db = await source.OpenConnectionAsync(ct);
        await using var tx = await db.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead, ct);
        var snapshot = await Read(db, firm, ct);
        var previous = snapshot.Store["rows"]!.AsArray().ToDictionary(r => r!["id"]!.ToString(), r => r!);
        return await SubmissionAsync(db, firm, apply(snapshot), previous, ct);
    }

    private static async Task<SubmissionPlan?> SubmissionAsync(NpgsqlConnection db, Guid firm, JsonObject store,
        Dictionary<string, JsonNode> previous, CancellationToken ct)
    {
        var rows = store["rows"]!.AsArray();
        foreach (var task in rows)
        {
            if (task!["kind"]!.ToString() != "tasks") continue;
            var data = task["data"]!;
            if (data["engineAction"]?.ToString() == "提交")
            {
                var record = rows.First(r => r!["id"]!.ToString() == data["source"]!.ToString())!;
                return await ReadPlanAsync(db, firm, task, record, null, ct);
            }
            if (data["approvalPlan"] is JsonNode plan && task["history"]!.AsArray().LastOrDefault()?["action"]?.ToString() is "提交" or "补正重提")
            {
                previous.TryGetValue(task["id"]!.ToString(), out var old);
                if (!JsonNode.DeepEquals(task["history"],old?["history"]))
                    return JsonSerializer.Deserialize<SubmissionPlan>(plan.ToString(), ApprovalJson);
            }
        }
        return null;
    }

    // A returned application normally keeps its release. A team change must resolve
    // the new team's binding. The task ID and past workflow instances stay intact.
    private static string PriorBindingTask(JsonNode task) =>
        task["data"]?["engineAction"]?.ToString()=="提交" && task["data"]?["engineReroute"]?.ToString()=="1"
            ? "" : task["id"]!.ToString();

    private static async Task<SubmissionPlan> ReadPlanAsync(NpgsqlConnection db, Guid firm, JsonNode task,
        JsonNode record, long? release, CancellationToken ct)
    {
        var d = task["data"]!;
        await using var cmd = new NpgsqlCommand("""
            SELECT v.name,r.version,v.graph::text,coalesce((
              SELECT jsonb_object_agg(n.node_id,coalesce((
                SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.display_name) ORDER BY u.display_name,u.id)
                FROM wf_node_users(r.firm_id,r.id,n.node_id,@owner,@applicant,@lawyer,@team) u),'[]'::jsonb))
              FROM wf_node n WHERE n.release_id=r.id AND n.properties->>'kind'='approval'),'{}')::text,r.id::text
            FROM wf_release r JOIN flow_version v ON (v.flow_id,v.version)=(r.flow_id,r.version)
            WHERE r.firm_id=@firm AND r.id=coalesce(@release,wf_submission_release(@firm,@task,@business,@team,@pinned))
            """, db);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("task",PriorBindingTask(task));
        cmd.Parameters.AddWithValue("team",task["team"]!.ToString());
        cmd.Parameters.AddWithValue("business",(d["routeKey"] ?? d["process"])!.ToString());
        cmd.Parameters.AddWithValue("pinned",d["releaseId"]?.ToString() ?? "");
        cmd.Parameters.AddWithValue("applicant",task["owner"]!.ToString());
        cmd.Parameters.AddWithValue("owner",record["owner"]!.ToString());
        cmd.Parameters.AddWithValue("lawyer",record["data"]!["lawyer"]?.ToString() ?? "");
        cmd.Parameters.AddWithValue("release",NpgsqlTypes.NpgsqlDbType.Bigint,(object?)release ?? DBNull.Value);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
            throw new ApplicationFault(FaultKind.InvalidInput,PriorBindingTask(task)==""
                ? "新归属没有匹配的已发布流程或原表单版本。请检查流程配置或重新发起申请。"
                : "当前流程版本不可用，请刷新后选择已发布的流程");
        var graph = JsonSerializer.Deserialize<FlowGraph>(reader.GetString(2),ApprovalJson)!;
        var candidates = JsonSerializer.Deserialize<Dictionary<string,ApprovalPerson[]>>(reader.GetString(3),ApprovalJson)!;
        // On submission the worker reads the source row. For historical forecasts prefer the frozen inputs.
        var values = release.HasValue && d["process"]?.ToString() != "自定义申请" && d["snapshot"] is JsonNode snapshot
            ? JsonNode.Parse(snapshot.ToString())! : record["data"]!;
        var amountText = values["amount"]?.ToString();
        var category = values["type"]?.ToString() ?? "";
        if (graph.Business != "受案" && values["applicationForm"] is JsonNode bound)
        {
            var form = JsonNode.Parse(bound.ToString())!;
            foreach (var field in form["definition"]!["fields"]!.AsArray())
            {
                if (field is null) continue;
                var answer = form["answers"]?[field["key"]!.ToString()]?.ToString() ?? "";
                if (field["kind"]!.ToString() == "amount") amountText = answer;
                if (field["kind"]!.ToString() == "category") category = answer;
            }
        }
        var amount = 0m;
        if (graph.Nodes.Any(n => n.Kind == "condition" && n.Field == "amount") && !string.IsNullOrWhiteSpace(amountText)
            && !decimal.TryParse(amountText, NumberStyles.Float, CultureInfo.InvariantCulture, out amount))
            throw new ApplicationFault(FaultKind.InvalidInput,"流程使用金额判断条件，请填写有效金额。");
        var nodes = graph.Nodes.ToDictionary(n => n.Id);
        var outgoing = graph.Edges.ToLookup(e => e.Source);
        var start = graph.Nodes.Single(n => n.Kind == "start");
        IEnumerable<FlowEdge> Exits(FlowNode n) => n.Kind == "condition"
            ? outgoing[n.Id].Where(e => e.Branch == (graph.Matches(n, amount, n.Field is "letterStage" or "letterDeposit" ? values[n.Field]?.ToString() ?? "" : category, true) ? "yes" : "no"))
            : outgoing[n.Id];
        var normal = new HashSet<string>();
        for (FlowNode? n = start; n != null && normal.Add(n.Id);)
        {
            var next = Exits(n).FirstOrDefault(e => e.Branch != "rejected");
            n = next == null ? null : nodes[next.Target];
        }
        var seen = new HashSet<string>();
        var steps = new List<ApprovalStep>();
        void Visit(FlowNode n)
        {
            if (!seen.Add(n.Id)) return;
            foreach (var edge in Exits(n).OrderBy(e => e.Branch == "rejected" ? 0 : 1))
                Visit(nodes[edge.Target]);
            if (n.Kind == "approval")
                steps.Add(new(n.Id,n.Label,n.ApprovalMode ?? "any",!normal.Contains(n.Id),candidates[n.Id]));
        }
        Visit(start);
        steps.Reverse();
        return new(reader.GetString(0),reader.GetInt32(1),steps,reader.GetString(4));
    }

    public async Task<JsonObject> ProgressAsync(Guid firm, string instance, Func<WorkspaceSnapshot, Task<string[]>> visible, CancellationToken ct)
    {
        await using var db = await source.OpenConnectionAsync(ct);
        // Resolve visibility and history against one database snapshot, including
        // concurrent changes of candidate, team, or approval round.
        await using var tx = await db.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead, ct);
        // A case or its parent project may be confidential. Keep both case links
        // and sibling tasks for the source, without hydrating unrelated ledgers.
        await using var scope = new NpgsqlCommand("""
            SELECT array_remove(ARRAY[i.task_id,i.source_id,d.case_id,p.id,p.case_id],NULL)
                || ARRAY(SELECT t.id FROM oa_approval_task t WHERE t.firm_id=i.firm_id AND t.source=i.source_id)
            FROM wf_intake_instance i
            JOIN oa_domain_document d ON (d.firm_id,d.id)=(i.firm_id,i.source_id)
            LEFT JOIN oa_project p ON p.firm_id=i.firm_id AND p.id=d.data->>'projectId'
            WHERE i.firm_id=@firm AND i.instance_id=@instance
            """,db);
        scope.Parameters.AddWithValue("firm",firm);
        scope.Parameters.AddWithValue("instance",instance);
        if (await scope.ExecuteScalarAsync(ct) is not string[] ids)
            throw new ApplicationFault(FaultKind.NotFound,"找不到可查看的审批记录");
        var snapshot = await Read(db,firm,ct,kinds:["people","departments","roles"],ids:ids);
        var visibleRecords = await visible(snapshot);
        // A pending or already handled task elsewhere can grant an approval menu
        // to a user with no explicit menu grant. Check the full policy on a miss.
        if (visibleRecords.Length == 0)
            visibleRecords = await visible(await Read(db,firm,ct));
        if (visibleRecords.Length == 0)
            throw new ApplicationFault(FaultKind.NotFound,"找不到可查看的审批记录");
        await using var cmd = new NpgsqlCommand("""
            SELECT i.release_id,t.body::text,c.body::text,jsonb_build_object(
              'state',i.state,'current',i.node_id,'activities',i.activity_path,
              'pending',coalesce((SELECT jsonb_agg(u.display_name ORDER BY u.display_name,u.id)
                 FROM wf_pending_users(@firm,@instance) u),'[]'),
              'actions',coalesce((SELECT jsonb_agg(jsonb_build_object('task',a.engine_task,'node',a.node_name,
                 'actor',a.actor_name,'action',a.action,'at',to_char(a.recorded_at AT TIME ZONE 'Asia/Hong_Kong','YYYY-MM-DD HH24:MI'),
                 'note',a.note) ORDER BY a.recorded_at,a.command_id) FROM wf_intake_action a WHERE a.instance_id=i.instance_id),'[]'),
              'plan',(SELECT cmd.submission_plan FROM wf_intake_action a JOIN wf_intake_command cmd ON cmd.id=a.command_id
                  WHERE a.instance_id=i.instance_id AND a.action='提交' LIMIT 1))::text
            FROM wf_intake_instance i JOIN oa_workspace_record t ON (t.firm_id,t.id)=(i.firm_id,i.task_id)
            JOIN oa_workspace_record c ON (c.firm_id,c.id)=(i.firm_id,i.source_id)
            WHERE i.firm_id=@firm AND i.instance_id=@instance AND (i.task_id=ANY(@visible) OR i.source_id=ANY(@visible))
            """,db);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("instance",instance);
        cmd.Parameters.AddWithValue("visible",visibleRecords);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw new ApplicationFault(FaultKind.NotFound,"审批记录不存在");
        var result = JsonNode.Parse(reader.GetString(3))!.AsObject();
        result["forecast"] = result["plan"] is null;
        if (result["plan"] is null)
        {
            var release = reader.GetInt64(0);
            var task = JsonNode.Parse(reader.GetString(1))!;
            var record = JsonNode.Parse(reader.GetString(2))!;
            await reader.CloseAsync();
            result["plan"] = JsonSerializer.SerializeToNode(await ReadPlanAsync(db,firm,task,record,release,ct),ApprovalJson);
        }
        return result;
    }
}
