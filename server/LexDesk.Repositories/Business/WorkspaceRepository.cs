using System.Data;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace LexDesk.Repositories.Business;

internal sealed partial class WorkspaceRepository(NpgsqlDataSource source, IFileObjectStore files) : IWorkspaceRepository, IBusinessOutbox
{
    private const string SnapshotSql = """
        WITH directory AS (
          SELECT jsonb_build_object('members', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id',u.id,'title',u.display_name,'account',u.username,
              'enabled',u.enabled,'approvalRoles',coalesce((
              SELECT string_agg(r.id::text,'、' ORDER BY r.id) FROM role_member rm JOIN firm_role r ON r.id=rm.role_id
              WHERE rm.user_id=u.id AND r.enabled AND r.deleted_at IS NULL),''),'phone',u.office_phone,'deleted',u.deleted_at IS NOT NULL,
              'accountManager',EXISTS(SELECT 1 FROM role_member rm JOIN firm_role fr ON fr.id=rm.role_id
              WHERE rm.user_id=u.id AND fr.enabled AND fr.deleted_at IS NULL AND fr.permissions ? 'roles.manage'),'teams',coalesce((
              SELECT string_agg(tm.team_id::text,'、' ORDER BY tm.team_id) FROM team_member tm WHERE tm.user_id=u.id),''),
              'grants',coalesce((SELECT string_agg(DISTINCT grant_code,'、' ORDER BY grant_code)
                FROM role_member m JOIN firm_role r ON r.id=m.role_id AND r.firm_id=m.firm_id
                CROSS JOIN LATERAL jsonb_array_elements_text(r.permissions) perm(value)
                CROSS JOIN LATERAL (SELECT CASE WHEN value='roles.manage' THEN 'system'
                    WHEN value LIKE 'oa.%' THEN substring(value from 4) END grant_code) g
                WHERE m.user_id=u.id AND r.enabled AND r.deleted_at IS NULL),'')) ORDER BY u.id)
            FROM app_user u WHERE u.firm_id=@firm),'[]'), 'teams',coalesce((
            SELECT jsonb_agg(jsonb_build_object('id',id,'title',name,'type',unit_type,'enabled',active) ORDER BY id)
            FROM team WHERE firm_id=@firm),'[]'),'launches',coalesce((SELECT jsonb_agg(jsonb_build_object(
               'business',r.business,'flowId',r.flow_id,'releaseId',r.id::text,'flowVersion',r.version,'name',v.name,
              'formId',f.form_id,'formVersion',f.version,'formName',f.name,'fields',f.fields,'layout',f.layout,'designer',f.designer,
              'teams',(SELECT jsonb_agg(b.team_key ORDER BY b.team_key) FROM wf_current_business_binding b WHERE b.release_id=r.id)) ORDER BY v.name,r.id)
              FROM wf_release r JOIN flow_version v ON v.flow_id=r.flow_id AND v.version=r.version
              JOIN wf_bound_form_version f ON (f.firm_id,f.form_id,f.version)=(r.firm_id,r.form_id,r.form_version)
              WHERE r.firm_id=@firm AND r.business='自定义申请' AND EXISTS(SELECT FROM wf_current_business_binding b WHERE b.release_id=r.id)),'[]'),'flowRoutes',coalesce((SELECT jsonb_agg(jsonb_build_object(
              'business',b.business,'team',b.team_key,'releaseId',r.id::text,'name',v.name,'version',r.version,
              'depositBranch',EXISTS(SELECT 1 FROM jsonb_array_elements(v.graph->'nodes') n WHERE n->>'field'='letterDeposit')) ORDER BY b.business,b.team_key)
              FROM wf_current_business_binding b JOIN wf_release r ON r.id=b.release_id JOIN flow_version v ON v.flow_id=r.flow_id AND v.version=r.version
              WHERE b.firm_id=@firm),'[]')) AS doc
        )
        SELECT f.name, d.doc::text, coalesce(w.serial,1000),
          coalesce((SELECT jsonb_agg(CASE WHEN body->'data'->>'instanceId' IS NULL THEN body ELSE
              jsonb_set(jsonb_set(CASE WHEN body->>'kind'='tasks' AND body->>'status'='审批中'
                THEN jsonb_set(body,'{data}',(body->'data') || coalesce(wf_reassignment_options(@firm,body->'data'->>'instanceId'),'{}'))
                ELSE body END,'{data,candidateIds}',to_jsonb(coalesce((SELECT string_agg(u.id::text,'、' ORDER BY u.id)
                FROM wf_pending_users(@firm,body->'data'->>'instanceId') u),''))),'{data,enginePath}',to_jsonb(coalesce((SELECT jsonb_agg(jsonb_build_object(
                'name',node_name,'finished',finished_at IS NOT NULL) ORDER BY seq)
                FROM wf_intake_steps(@firm,body->'data'->>'instanceId')),'[]'::jsonb)::text)) END
              ORDER BY body->>'date' DESC,id DESC) FROM oa_workspace_record WHERE firm_id=@firm),'[]')::text,
          coalesce((SELECT jsonb_agg(event_id) FROM oa_inbox WHERE firm_id=@firm),'[]')::text,pg_current_snapshot()::text,
          ARRAY(SELECT message_id FROM oa_personal_read WHERE firm_id=@firm AND actor=@reader),
          (f.profile || jsonb_build_object('name',f.name,'revision',f.profile_version,
             'templates',coalesce((SELECT jsonb_object_agg(template,filename) FROM oa_letter_template WHERE firm_id=f.id),'{}')))::text
        FROM law_firm f CROSS JOIN directory d LEFT JOIN oa_workspace w ON w.firm_id=f.id WHERE f.id=@firm
        """;

    private static async Task<WorkspaceSnapshot> Read(NpgsqlConnection db, Guid firm, CancellationToken ct, Guid? actor = null, string[]? kinds = null, string[]? ids = null)
    {
        var sql = SnapshotSql;
        if (kinds is not null)
            sql = sql.Replace("FROM oa_workspace_record WHERE firm_id=@firm",
                "FROM oa_workspace_record WHERE firm_id=@firm AND id IN (SELECT id FROM oa_record WHERE firm_id=@firm AND (kind=ANY(@kinds) OR id=ANY(@ids)))");
        if (kinds is not null && !kinds.Contains("events"))
            sql=sql.Replace("coalesce((SELECT jsonb_agg(event_id) FROM oa_inbox WHERE firm_id=@firm),'[]')::text","'[]'::text");
        await using var cmd = new NpgsqlCommand(sql, db);
        cmd.Parameters.AddWithValue("reader",actor??Guid.Empty);
        if(kinds is not null)
        {
            cmd.Parameters.AddWithValue("kinds",kinds);
            cmd.Parameters.AddWithValue("ids",ids??Array.Empty<string>());
        }
        cmd.Parameters.AddWithValue("firm", firm);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        if (!await r.ReadAsync(ct)) throw new ApplicationFault(FaultKind.NotFound, "律所不存在");
        var store = new JsonObject { ["version"] = 1, ["serial"] = r.GetInt32(2), ["rows"] = JsonNode.Parse(r.GetString(3)),
            ["firmProfile"] = JsonNode.Parse(r.GetString(7)) };
        if (actor is Guid user)
        {
            var reads=r.GetFieldValue<string[]>(6).ToHashSet();
            if (reads.Count>0)
            foreach (var record in store["rows"]!.AsArray())
            {
                var id=record!["id"]!.ToString();
                var data=record["data"]!;
                if(id==user.ToString())
                    data["reminderReads"]=Merge(data["reminderReads"], reads.Where(x=>x.StartsWith("rem-",StringComparison.Ordinal)));
                else if(reads.Contains(id)) data["readers"]=Merge(data["readers"],[user.ToString()]);
            }
        }
        return new(r.GetString(0), store, r.GetString(1), r.GetString(4),r.GetString(5));
        static string Merge(JsonNode? old,IEnumerable<string> values) =>
            string.Join("、",(old?.ToString()??"").Split('、',StringSplitOptions.RemoveEmptyEntries).Concat(values).Distinct());
    }

    public async Task<JsonArray> ConfigurationAuditAsync(Guid firm, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            SELECT jsonb_build_object('id','config-'||a.id,'kind',CASE split_part(a.action,'.',1)
                WHEN 'firm' THEN 'firmProfile' WHEN 'personnel' THEN 'people' WHEN 'role' THEN 'roles' WHEN 'form' THEN 'forms' ELSE 'flows' END,
                'title',coalesce(a.after_values->>'律所全称',a.after_values->>'姓名',a.before_values->>'姓名',a.after_values->>'表单',p.display_name,r.name,t.name,a.target_id::text),
                'status',CASE a.action WHEN 'firm.save' THEN '保存律所基础信息' WHEN 'personnel.delete' THEN '删除人员' WHEN 'personnel.save' THEN '保存人员'
                WHEN 'role.save' THEN '保存角色' WHEN 'role.delete' THEN '删除角色' WHEN 'form.delete' THEN '删除表单' WHEN 'flow.delete' THEN '删除流程' WHEN 'form.save' THEN '保存表单' WHEN 'form.publish' THEN '发布表单' WHEN 'flow.publish' THEN '发布流程' ELSE '保存流程' END,
                'date',(a.recorded_at AT TIME ZONE 'Asia/Hong_Kong')::date,'owner',a.actor_id,'caseId','','team','','history','[]'::jsonb,
                'data',jsonb_build_object('source',a.target_id,'type','系统设置','at',to_char(a.recorded_at AT TIME ZONE 'Asia/Hong_Kong','YYYY-MM-DD HH24:MI:SS'),
                  'by',coalesce(a.actor_name,u.display_name),'note','版本 '||a.revision,
                  'before',coalesce(nullif(a.before_values,'null'::jsonb)::text,''),'after',coalesce(nullif(a.after_values,'null'::jsonb)::text,'')))::text
            FROM configuration_audit a JOIN app_user u ON u.firm_id=a.firm_id AND u.id=a.actor_id
            LEFT JOIN app_user p ON a.action LIKE 'personnel.%' AND p.id=a.target_id AND p.firm_id=a.firm_id
            LEFT JOIN firm_role r ON a.action LIKE 'role.%' AND r.id=a.target_id AND r.firm_id=a.firm_id
            LEFT JOIN flow_template t ON a.action LIKE 'flow.%' AND t.id=a.target_id AND t.firm_id=a.firm_id
            WHERE a.firm_id=@firm ORDER BY a.recorded_at DESC
            """);
        cmd.Parameters.AddWithValue("firm",firm);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var rows = new JsonArray();
        while(await reader.ReadAsync(ct)) rows.Add(JsonNode.Parse(reader.GetString(0)));
        return rows;
    }

    public async Task<WorkspaceSnapshot> ReadAsync(Guid firm, CancellationToken ct, Guid? actor = null)
    {
        await using var db = await source.OpenConnectionAsync(ct);
        return await Read(db, firm, ct, actor);
    }

    private async Task<bool?> TryExecuteAsync(Guid firm, Mutation m, Func<WorkspaceSnapshot, JsonObject> apply, string? countersignTask, CancellationToken ct)
    {
        await using var db = await source.OpenConnectionAsync(ct);
        await using var tx = await db.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await LockCommandAsync(db,firm,m,ct);
        await using var seen = new NpgsqlCommand("SELECT fingerprint FROM oa_command WHERE firm_id=@firm AND id=@id AND actor=@actor", db);
        seen.Parameters.AddWithValue("firm", firm);
        seen.Parameters.AddWithValue("id", m.Id);
        seen.Parameters.AddWithValue("actor", m.Actor);
        if (await seen.ExecuteScalarAsync(ct) is string prior)
        {
            if (prior != m.Fingerprint) throw new ApplicationFault(FaultKind.Conflict, "同一请求编号不能用于不同操作");
            await tx.CommitAsync(ct);
            return true;
        }
        if (countersignTask is not null)
        {
            // Waiting signers need only the current task state. Avoid rebuilding
            // the firm's workspace under the shared task's lock on every retry.
            await using var pending = new NpgsqlCommand("""
                SELECT 1 FROM oa_approval_task t
                JOIN wf_intake_instance i ON (i.firm_id,i.task_id)=(t.firm_id,t.id)
                WHERE t.firm_id=@firm AND t.id=@task AND t.status='流转中'
                  AND i.ended_at IS NULL AND i.current_task=@pinned
                """, db);
            pending.Parameters.AddWithValue("firm", firm);
            pending.Parameters.AddWithValue("task", m.Command!.Id!);
            pending.Parameters.AddWithValue("pinned", countersignTask);
            if (await pending.ExecuteScalarAsync(ct) is not null) return null;
        }
        var snapshot = await Read(db, firm, ct, kinds:CommandKinds(m));
        var previous = snapshot.Store["rows"]!.AsArray().ToDictionary(n => n!["id"]!.GetValue<string>(), n => n!);
        if (countersignTask is not null)
        {
            var task = previous.GetValueOrDefault(m.Command!.Id!);
            if (task?["data"]?["engineTaskId"]?.ToString() != countersignTask)
                throw new ApplicationFault(FaultKind.Conflict,"会签节点已变更，请刷新后重试");
            if (task["status"]?.ToString() == "流转中") return null;
        }
        var updated = apply(snapshot);
        var refreshUsers = new HashSet<Guid>();
        if (updated["personalReads"] is JsonArray)
        {
            var messages=updated["personalReads"]!.AsArray().Select(x=>x!.ToString()).ToArray();
            await using var mark=new NpgsqlCommand("""
                INSERT INTO oa_personal_read(firm_id,actor,message_id)
                SELECT @firm,@actor,unnest(@ids::text[]) ON CONFLICT DO NOTHING
                """,db);
            mark.Parameters.AddWithValue("ids",messages);
            mark.Parameters.AddWithValue("actor",m.Actor);
            mark.Parameters.AddWithValue("firm",firm);
            if (await mark.ExecuteNonQueryAsync(ct) > 0) refreshUsers.Add(m.Actor);
            updated["rows"]=new JsonArray();
        }
        var submission = await SubmissionAsync(db, firm, updated, previous, ct);
        if (submission is not null)
        {
            var empty = submission.Nodes.Where(n => n.People.Length == 0).Select(n => "「" + n.Name + "」").ToList();
            if (empty.Count > 0)
                throw new ApplicationFault(FaultKind.InvalidInput, string.Join("、", empty) + "没有可办理的审批人，请检查岗位成员、团队范围和回避设置。");
        }
        var events = new List<string>();
        bool intakeRequested = false;
        await using var upsert = new NpgsqlCommand("""
            SELECT oa_write_record(@firm,@body)
            """, db);
        upsert.Parameters.AddWithValue("firm", firm);

        var body = upsert.Parameters.Add("body", NpgsqlDbType.Jsonb);
        var changed=updated["rows"]!.AsArray().Where(row =>
            (m.Module=="settings" || row!["kind"]!.ToString() is not ("people" or "roles" or "departments" or "rules" or "flows" or "dictionaries") ||
                !previous.ContainsKey(row["id"]!.ToString())) &&
            !JsonNode.DeepEquals(previous.GetValueOrDefault(row!["id"]!.ToString()),row)).ToArray();
        if(changed.Length>0)
        {
            await using var guard=new NpgsqlCommand("""
                SELECT id, last_write IS NULL OR pg_visible_in_snapshot(last_write,@point::pg_snapshot)
                FROM oa_record WHERE firm_id=@firm AND id=ANY(@ids) ORDER BY id FOR UPDATE
                """,db);
            guard.Parameters.AddWithValue("firm",firm);
            guard.Parameters.AddWithValue("ids",changed.Select(row=>row!["id"]!.ToString()).ToArray());
            guard.Parameters.AddWithValue("point",snapshot.ReadPoint!);
            await using var locked=await guard.ExecuteReaderAsync(ct);
            while(await locked.ReadAsync(ct))
                if (!locked.GetBoolean(1) || !previous.ContainsKey(locked.GetString(0)))
                    throw new ApplicationFault(FaultKind.Conflict,"该单据刚刚发生变化，请核对本单后重试");
        }
        foreach (var row in changed)
        {
            string key = row!["id"]!.GetValue<string>();
            previous.TryGetValue(key, out var old);
            var status = row["status"]!.ToString();
            if (row["kind"]!.ToString()=="opinions" && status!=old?["status"]?.ToString() &&
                (status is "审批中" or "已签发" || status == "流转中" && submission is not null))
            {
                var position = await CheckOpinionSealAsync(db,firm,row,ct);
                if (status == "已签发")
                {
                    var file = await StoreOpinionOutputAsync(db,firm,m,row,position,ct);
                    row["data"]!["stampedFile"] = file.Filename + "~" + file.Id;
                }
            }
            if (old is null && row["kind"]!.GetValue<string>() == "events") events.Add(key);
            // Flowable emits a separate notification in its decision transaction.
            // Do not wake up reviewers while that decision is still pending.
            if (row["data"]?["engineAction"] is null &&
                row["kind"]!.ToString() is "tasks" or "projectWork" or "projectStages" or "calendar")
            {
                refreshUsers.Add(m.Actor);
                IncludeParticipants(old);
                IncludeParticipants(row);
                void IncludeParticipants(JsonNode? item)
                {
                    if (item is null) return;
                    if (Guid.TryParse(item["owner"]?.ToString(), out var owner)) refreshUsers.Add(owner);
                    foreach (var field in new[] { "candidateIds", "assignee", "reviewer", "person" })
                        foreach (var user in (item["data"]?[field]?.ToString() ?? "").Split('、'))
                            if (Guid.TryParse(user, out var participant)) refreshUsers.Add(participant);
                }
            }
            static IEnumerable<string> Attachments(JsonNode? record) =>
                new[] { "materials", "formMaterials", "stampedFile", "invoiceQr" }.SelectMany(field =>
                    (record?["data"]?[field]?.GetValue<string>() ?? "").Split('、', StringSplitOptions.RemoveEmptyEntries));
            var materials = Attachments(row);
            var existing = Attachments(old);
            var toVerify = materials.Except(existing).ToHashSet();
            var stampedFile = row["data"]?["stampedFile"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(stampedFile) && stampedFile != old?["data"]?["stampedFile"]?.GetValue<string>())
                toVerify.Add(stampedFile);
            foreach (var material in toVerify)
            {
                var parts = material.Split('~');
                if (parts.Length != 2 || !Guid.TryParse(parts[1], out var attachment))
                    throw new ApplicationFault(FaultKind.InvalidInput, "请先上传真实附件");
                await using var verify = new NpgsqlCommand("SELECT 1 FROM oa_attachment WHERE id=@id AND firm_id=@firm AND owner_id=@actor AND filename=@name", db);
                verify.Parameters.AddWithValue("id", attachment);
                verify.Parameters.AddWithValue("firm", firm);
                verify.Parameters.AddWithValue("actor", m.Actor);
                verify.Parameters.AddWithValue("name", parts[0]);
                if (row["data"]?["stampedFile"]?.GetValue<string>() == material)
                {
                    var original = row["data"]?["materials"]?.GetValue<string>()?.Split('~').Last();
                    if (!Guid.TryParse(original, out var originalId)) throw new ApplicationFault(FaultKind.InvalidInput,"用章原件无效");
                    verify.CommandText = """
                        SELECT a.seal_name FROM oa_attachment a
                        JOIN oa_seal s ON (s.firm_id,s.id,s.revision)=(a.firm_id,a.seal_id,a.seal_revision)
                        WHERE a.id=@id AND a.firm_id=@firm AND a.owner_id=@actor AND a.filename=@name
                          AND a.stamp_record=@record AND a.stamp_source=@original AND s.enabled
                        FOR SHARE OF s
                        """;
                    verify.Parameters.AddWithValue("record",key);
                    verify.Parameters.AddWithValue("original",originalId);
                    if (await verify.ExecuteScalarAsync(ct) is not string sealName)
                        throw new ApplicationFault(FaultKind.Forbidden, "盖章件无效或印章已变更，请重新选择印章");
                    row["data"]!["usedSealName"] = sealName;
                    continue;
                }
                if (await verify.ExecuteScalarAsync(ct) is null)
                    throw new ApplicationFault(FaultKind.Forbidden, "附件不存在或未获授权");
            }
            if (row["kind"]!.GetValue<string>() == "departments" && row["history"]!.AsArray().LastOrDefault()?["actor"]?.GetValue<string>() == m.Actor.ToString()
                && m.Module == "settings" && !JsonNode.DeepEquals(old?["history"], row["history"]))
                await SyncOrganization(db, firm, row, ct);

            if (row["kind"]!.ToString() == "tasks" && row["data"] is JsonObject data &&
                data["engine"]?.ToString() == "flowable" && data["engineAction"] is JsonNode action)
            {
                Guid? opinionAttachment = null;
                if (action.ToString() == "通过" && m.Opinion is { } output)
                {
                    if (output.EngineTask != data["engineTaskId"]?.ToString())
                        throw new ApplicationFault(FaultKind.Conflict,"当前节点已变更，请刷新后重试");
                    var opinion = updated["rows"]!.AsArray().Single(r => r!["id"]!.ToString() == data["source"]!.ToString())!;
                    var position = await CheckOpinionSealAsync(db,firm,opinion,ct);
                    opinionAttachment = (await StoreOpinionOutputAsync(db,firm,m,opinion,position,ct)).Id;
                }
                await using var enqueue = new NpgsqlCommand("""
                    INSERT INTO wf_intake_command(id,firm_id,release_id,source_id,task_id,actor_id,action,
                        expected_task,previous_case_status,previous_task_status,note,disposition,reassign_to,reassign_from,submission_plan,opinion_attachment_id)
                    SELECT @id,@firm,b.release_id,@case,@task,@actor,@action,@expected,@beforeCase,
                        @beforeTask,@note,@disposition,nullif(@target,'')::uuid,nullif(@origin,'')::uuid,@plan,@opinionAttachment
                    FROM (SELECT wf_submission_release(@firm,@priorTask,@business,@team,@pinned) AS release_id) b
                    WHERE b.release_id IS NOT NULL AND (@checked='' OR b.release_id::text=@checked)
                    """, db);
                enqueue.Parameters.AddWithValue("id", m.Id);
                enqueue.Parameters.AddWithValue("firm", firm);
                enqueue.Parameters.AddWithValue("actor", m.Actor);
                enqueue.Parameters.AddWithValue("task", key);
                enqueue.Parameters.AddWithValue("priorTask", PriorBindingTask(row));
                enqueue.Parameters.AddWithValue("case", data["source"]!.ToString());
                enqueue.Parameters.AddWithValue("business", data["routeKey"]?.ToString() ?? data["process"]!.ToString());
                enqueue.Parameters.AddWithValue("pinned", data["releaseId"]?.ToString() ?? "");
                enqueue.Parameters.AddWithValue("team", row["team"]?.ToString() ?? "");
                enqueue.Parameters.AddWithValue("action", action.ToString());
                enqueue.Parameters.AddWithValue("expected", data["engineTaskId"]?.ToString() ?? "");
                enqueue.Parameters.AddWithValue("checked", submission?.ReleaseId ?? "");
                enqueue.Parameters.AddWithValue("plan", NpgsqlDbType.Jsonb, submission is null ? DBNull.Value : System.Text.Json.JsonSerializer.Serialize(submission, ApprovalJson));
                enqueue.Parameters.AddWithValue("opinionAttachment", NpgsqlDbType.Uuid, (object?)opinionAttachment ?? DBNull.Value);
                foreach (var (parameter, field) in new[] { ("beforeTask","beforeTask"), ("beforeCase","beforeCase"),
                    ("note","engineNote"), ("disposition","engineDisposition"), ("target","engineTarget"), ("origin","engineOrigin") })
                    enqueue.Parameters.AddWithValue(parameter, data[field]?.ToString() ?? "");
                if (await enqueue.ExecuteNonQueryAsync(ct) != 1)
                    throw new ApplicationFault(FaultKind.InvalidInput, "当前流程版本不可用，请刷新后选择已发布的流程");
                foreach (var field in new[] { "engineAction","engineNote","engineDisposition","engineTarget","engineOrigin","beforeTask","beforeCase" })
                    data.Remove(field);
                intakeRequested = true;
            }
            if (row["data"] is JsonObject projectedData)
                foreach (var field in new[] { "enginePath","replacementUsers","pendingSeats","assignmentMode" })
                    projectedData.Remove(field);
            body.Value = row.ToJsonString();
            try
            {
                await upsert.ExecuteNonQueryAsync(ct);
            }
            catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UniqueViolation &&
                error.ConstraintName is "oa_import_original_uq" or "oa_letter_reserved_number_uq" or
                    "oa_letter_number_uq" or "oa_case_number_uq" or "oa_intake_number_uq" or
                    "oa_seal_number_uq" or "oa_archive_number_uq" or "oa_reserved_number_uq")
            {
                throw new ApplicationFault(FaultKind.Conflict, "该编号已被占用，请刷新后核对业务台账。");
            }
        }
        await using var journal = new NpgsqlCommand("""
            INSERT INTO oa_command(firm_id,id,actor,fingerprint,module,operation)
            VALUES(@firm,@id,@actor,@fingerprint,@module,@operation);
            """, db);
        journal.Parameters.AddWithValue("firm", firm);
        journal.Parameters.AddWithValue("id", m.Id);
        journal.Parameters.AddWithValue("actor", m.Actor);
        journal.Parameters.AddWithValue("fingerprint", m.Fingerprint);
        journal.Parameters.AddWithValue("module", m.Module);
        journal.Parameters.AddWithValue("operation", m.Operation);
        await journal.ExecuteNonQueryAsync(ct);
        if (events.Count > 0 || refreshUsers.Count > 0)
        {
            await using var queue = new NpgsqlCommand("""
                INSERT INTO oa_outbox(id,firm_id,notifications,realtime_users)
                VALUES(@id,@firm,@events,@users)
                """, db);
            queue.Parameters.AddWithValue("id", Guid.NewGuid());
            queue.Parameters.AddWithValue("firm", firm);
            queue.Parameters.AddWithValue("events", events.ToArray());
            queue.Parameters.AddWithValue("users", refreshUsers.ToArray());
            await queue.ExecuteNonQueryAsync(ct);
        }
        if (m.ImportBatchId is Guid batchId)
        {
            await using var finish = new NpgsqlCommand("""
                UPDATE oa_import_batch_row r SET record_id=e.id FROM oa_historical_entry e
                WHERE r.batch_id=@batch AND r.firm_id=@firm AND e.firm_id=r.firm_id AND r.entry_type=e.type
                  AND e."oldNo"=r.original_no AND e.status='待核实';
                UPDATE oa_import_batch b SET committed_at=now()
                WHERE b.id=@batch AND b.firm_id=@firm AND b.actor_id=@actor AND committed_at IS NULL
                  AND NOT EXISTS(SELECT 1 FROM oa_import_batch_row WHERE batch_id=b.id AND (record_id IS NULL OR error<>''))
                RETURNING 1;
                """, db);
            finish.Parameters.AddWithValue("batch", batchId);
            finish.Parameters.AddWithValue("firm", firm);
            finish.Parameters.AddWithValue("actor", m.Actor);
            if (await finish.ExecuteScalarAsync(ct) is null)
                throw new ApplicationFault(FaultKind.Conflict, "批次已变更，请重新预览");
        }
        await tx.CommitAsync(ct);
        return intakeRequested;
    }

    public async Task<CommandProgress> CommandAsync(Guid firm, Guid actor, Guid id, CancellationToken ct)
    {
        await using var cmd=source.CreateCommand("""
            SELECT CASE WHEN q.id IS NULL THEN 'completed'
                        WHEN q.finished_at IS NOT NULL THEN CASE WHEN coalesce(q.error,'')='' THEN 'completed' ELSE 'failed' END
                        WHEN q.suspended_at IS NOT NULL THEN 'suspended' ELSE 'pending' END,q.source_id,q.error
            FROM oa_command c LEFT JOIN wf_intake_command q ON q.id=c.id AND q.firm_id=c.firm_id AND q.actor_id=c.actor
            WHERE c.firm_id=@firm AND c.actor=@actor AND c.id=@id
            """);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("actor",actor);
        cmd.Parameters.AddWithValue("id",id);
        await using var reader=await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw new ApplicationFault(FaultKind.NotFound,"未找到该请求");
        var state=reader.GetString(0);
        return new(id,state,reader.IsDBNull(1)?null:reader.GetString(1),state switch {
            "pending"=>"已受理，审批处理中，请勿重复提交",
            "suspended"=>"已受理，审批服务多次重试未成功，请联系管理员处理原单",
            "failed"=>reader.GetString(2), _=>null });
    }

    private static async Task SyncOrganization(NpgsqlConnection db, Guid firm, JsonNode row, CancellationToken ct)
    {
        var data = row["data"]!;
        var key = Guid.Parse(row["id"]!.GetValue<string>());
        var active = row["status"]!.GetValue<string>() == "启用";
        var members = active ? (data["members"]?.GetValue<string>() ?? "").Split('、', StringSplitOptions.RemoveEmptyEntries).Select(Guid.Parse).ToArray() : [];
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO team(id,firm_id,name,unit_type,active) VALUES(@id,@firm,@name,@type,@active)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,unit_type=excluded.unit_type,active=excluded.active;
            WITH removed AS (
              DELETE FROM team_member WHERE firm_id=@firm AND team_id=@id AND NOT(user_id=ANY(@members)) RETURNING user_id
            ), transferred AS (
              INSERT INTO team_member(firm_id,team_id,user_id)
              SELECT @firm,t.id,r.user_id FROM removed r JOIN team t ON t.id=@transfer AND t.active AND t.firm_id=@firm
              ON CONFLICT DO NOTHING
            ), added AS (
              INSERT INTO team_member(firm_id,team_id,user_id) SELECT @firm,@id,unnest(@members)
              ON CONFLICT DO NOTHING RETURNING user_id
            )
            UPDATE app_user SET revision=revision+1 WHERE id IN (SELECT user_id FROM removed UNION SELECT user_id FROM added)
            """, db);
        cmd.Parameters.AddWithValue("id", key);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("name", row["title"]!.GetValue<string>());
        cmd.Parameters.AddWithValue("type", data["type"]!.GetValue<string>());
        cmd.Parameters.AddWithValue("active", active);
        cmd.Parameters.AddWithValue("members", members);
        cmd.Parameters.AddWithValue("transfer", Guid.TryParse(data["transfer"]?.GetValue<string>(), out var transfer) ? transfer : Guid.Empty);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<Guid?> NextAsync(CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("SELECT id FROM oa_outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 1");
        return await cmd.ExecuteScalarAsync(ct) as Guid?;
    }

    public async Task PublishedAsync(Guid id, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("UPDATE oa_outbox SET published_at=now() WHERE id=@id AND published_at IS NULL");
        cmd.Parameters.AddWithValue("id", id);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<WorkspaceAudience?> DeliverAsync(Guid id, CancellationToken ct)
    {
        // A retry after an API restart must still find the audience, even when
        // consumed_at was already committed. Invalidation never grants access:
        // each browser reloads its own permission-filtered workspace.
        await using var cmd = source.CreateCommand("""
            WITH claimed AS (
                UPDATE oa_outbox SET consumed_at=now() WHERE id=@id AND consumed_at IS NULL RETURNING *
            ), inserted AS (
                INSERT INTO oa_inbox(firm_id,event_id)
                SELECT firm_id,unnest(notifications) FROM claimed ON CONFLICT DO NOTHING
            ), bumped AS (
                UPDATE oa_workspace SET delivery=delivery+1
                WHERE firm_id IN (SELECT firm_id FROM claimed WHERE cardinality(notifications)>0)
            ), target AS (
                SELECT firm_id, notifications, realtime_users FROM oa_outbox WHERE id=@id AND pushed_at IS NULL
            ), audience AS (
                SELECT unnest(realtime_users)::text AS member FROM target
                UNION ALL
                SELECT unnest(ARRAY[n.owner_id,t.owner_id] || string_to_array(n.recipients,'、')
                              || string_to_array(prior.recipients,'、'))
                FROM target o
                JOIN oa_notification n ON n.firm_id=o.firm_id AND n.id=ANY(o.notifications)
                LEFT JOIN oa_approval_task t ON t.firm_id=n.firm_id AND t.id=n.source
                LEFT JOIN oa_notification prior ON prior.firm_id=t.firm_id AND prior.source=t.id
            )
            SELECT o.firm_id, ARRAY(SELECT u.id FROM app_user u WHERE u.firm_id=o.firm_id
                AND u.enabled AND u.deleted_at IS NULL AND u.id::text IN (SELECT member FROM audience))
            FROM target o
            """);
        cmd.Parameters.AddWithValue("id", id);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? new WorkspaceAudience(reader.GetGuid(0), reader.GetFieldValue<Guid[]>(1)) : null;
    }

    public async Task PushedAsync(Guid id, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            UPDATE oa_outbox SET pushed_at=now() WHERE id=@id AND consumed_at IS NOT NULL AND pushed_at IS NULL
            """);
        cmd.Parameters.AddWithValue("id", id);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<PendingOpinionApproval?> OpinionApprovalToIssueAsync(Guid firm, Guid actor, Guid request, string task, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            SELECT o.id,i.current_task,i.node_id,cardinality(i.candidate_ids),v.graph::text,t.snapshot::text
            FROM oa_approval_task t
            JOIN oa_contract_opinion o ON (o.firm_id,o.id)=(t.firm_id,t.source)
            LEFT JOIN wf_intake_instance i ON (i.firm_id,i.task_id)=(t.firm_id,t.id) AND i.ended_at IS NULL
            LEFT JOIN wf_release r ON r.id=i.release_id
            LEFT JOIN flow_version v ON (v.flow_id,v.version)=(r.flow_id,r.version)
            WHERE t.firm_id=@firm AND t.id=@task AND t.status='审批中' AND o.status='审批中'
                AND NOT EXISTS (SELECT FROM oa_command WHERE firm_id=@firm AND id=@request AND actor=@actor)
            """);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("actor",actor);
        cmd.Parameters.AddWithValue("request",request);
        cmd.Parameters.AddWithValue("task",task);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        var sourceId = reader.GetString(0);
        if (reader.IsDBNull(1)) return new(sourceId, null);

        var graph = JsonSerializer.Deserialize<FlowGraph>(reader.GetString(4),ApprovalJson)!;
        var nodes = graph.Nodes.ToDictionary(node => node.Id);
        var current = nodes[reader.GetString(2)];
        if (current.ApprovalMode == "all" && reader.GetInt32(3) > 1) return null;

        var outgoing = graph.Edges.ToLookup(edge => edge.Source);
        var next = nodes[outgoing[current.Id].Single(edge => edge.Branch != "rejected").Target];
        var snapshot = JsonNode.Parse(reader.GetString(5))!;
        decimal.TryParse(snapshot["amount"]?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var amount);
        var category = snapshot["type"]?.ToString() ?? "";
        while (next.Kind == "condition")
        {
            var branch = graph.Matches(next, amount, next.Field is "letterStage" or "letterDeposit" ? snapshot[next.Field]?.ToString() ?? "" : category, true) ? "yes" : "no";
            next = nodes[outgoing[next.Id].Single(edge => edge.Branch == branch).Target];
        }
        return next.Kind == "end" ? new(sourceId, reader.GetString(1)) : null;
    }

    public Task UploadAsync(Guid firm, Guid actor, AttachmentFile file, CancellationToken ct, StampOrigin? stamp = null) =>
        StoreAttachmentAsync(null,firm,actor,file,ct,stamp);

    private static async Task<OpinionPosition> CheckOpinionSealAsync(NpgsqlConnection connection,Guid firm,JsonNode row,CancellationToken ct)
    {
        var data = row["data"]!;
        var placement = data["placement"]!.ToString();
        var pos = JsonSerializer.Deserialize<OpinionPosition>(placement,ApprovalJson)!;
        await using var check = new NpgsqlCommand("""
            SELECT name FROM oa_seal WHERE firm_id=@firm AND id=@id AND revision=@revision
                AND enabled AND opinion_default AND deleted_at IS NULL FOR SHARE
            """,connection);
        check.Parameters.AddWithValue("firm",firm);
        check.Parameters.AddWithValue("id",pos.SealId);
        check.Parameters.AddWithValue("revision",pos.Revision);
        if (await check.ExecuteScalarAsync(ct) is not string name)
            throw new ApplicationFault(FaultKind.Conflict,"意见书用章已变更或停用，请重新预览并确认位置");
        data["opinionSealName"] = name;
        return pos;
    }

    private async Task<StoredFile> StoreOpinionOutputAsync(NpgsqlConnection connection,Guid firm,Mutation mutation,JsonNode row,OpinionPosition pos,CancellationToken ct)
    {
        var data = row["data"]!;
        var output = mutation.Opinion;
        if (output is null || output.Origin.RecordId!=row["id"]!.ToString() || output.Placement!=data["placement"]!.ToString() ||
            output.Origin.Seal.Entry.Id!=pos.SealId || output.Origin.Seal.Entry.Revision!=pos.Revision ||
            pos.Source!=data["materials"]!.ToString() || output.Origin.OriginalId.ToString()!=pos.Source.Split('~').Last())
            throw new ApplicationFault(FaultKind.Conflict,"未生成与本次审核一致的盖章件，请重试");
        var file = output.File;
        using var stream = new MemoryStream(file.Contents,false);
        await StoreAttachmentAsync(connection,firm,mutation.Actor,new(file.Id,file.Filename,file.MediaType,stream),ct,output.Origin);
        return file;
    }

    private async Task StoreAttachmentAsync(NpgsqlConnection? connection,Guid firm, Guid actor, AttachmentFile file, CancellationToken ct, StampOrigin? stamp)
    {
        var key = $"{firm}/attachments/{file.Id}";
        await files.WriteAsync(key, file.Contents, ct);
        await using var owned = connection is null ? await source.OpenConnectionAsync(ct) : null;
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO oa_attachment(id,firm_id,owner_id,filename,media_type,object_key,stamp_record,stamp_source,seal_image_key,seal_id,seal_revision,seal_name)
            VALUES(@id,@firm,@actor,@name,@type,@key,@record,@original,@image,@seal,@revision,@sealName)
            """,connection ?? owned);
        cmd.Parameters.AddWithValue("key", key);
        cmd.Parameters.Add("record",NpgsqlDbType.Text).Value = (object?)stamp?.RecordId ?? DBNull.Value;
        cmd.Parameters.Add("original",NpgsqlDbType.Uuid).Value = (object?)stamp?.OriginalId ?? DBNull.Value;
        cmd.Parameters.Add("image",NpgsqlDbType.Text).Value = (object?)stamp?.Seal.Key ?? DBNull.Value;
        cmd.Parameters.Add("seal",NpgsqlDbType.Uuid).Value = (object?)stamp?.Seal.Entry.Id ?? DBNull.Value;
        cmd.Parameters.Add("revision",NpgsqlDbType.Integer).Value = (object?)stamp?.Seal.Entry.Revision ?? DBNull.Value;
        cmd.Parameters.Add("sealName",NpgsqlDbType.Text).Value = (object?)stamp?.Seal.Entry.Name ?? DBNull.Value;
        cmd.Parameters.AddWithValue("id", file.Id);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", actor);
        cmd.Parameters.AddWithValue("name", file.Filename);
        cmd.Parameters.AddWithValue("type", file.MediaType);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<AttachmentFile?> DownloadAsync(Guid firm, Guid id, Guid actor, bool linked, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            SELECT filename,media_type,contents,object_key FROM oa_attachment
            WHERE id=@id AND firm_id=@firm AND (@linked OR (owner_id=@actor AND NOT EXISTS (
                SELECT FROM wf_intake_command WHERE opinion_attachment_id=@id)))
            """);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", actor);
        cmd.Parameters.AddWithValue("linked", linked);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        return await r.ReadAsync(ct) ? new(id, r.GetString(0), r.GetString(1), r.IsDBNull(3) ? new MemoryStream(r.GetFieldValue<byte[]>(2)) : await files.OpenAsync(r.GetString(3), ct)) : null;
    }
}
