using LexDesk.Contracts.Business;
using LexDesk.Common;
using Npgsql;

namespace LexDesk.Repositories.Business;

internal sealed partial class WorkspaceRepository
{
    private static readonly string[] DirectoryKinds = ["people","departments","roles","rules","flows","dictionaries"];
    // All signers queue on one task. Leave headroom for the last signer and
    // workflow confirmation within the Android client's 60s read timeout.
    private static readonly TimeSpan CountersignWait = TimeSpan.FromSeconds(45);

    // A countersignature shares one engine task with the other signers. Pin it
    // before waiting so a delayed approval cannot advance a later node.
    private async Task<string?> CountersignTaskAsync(Guid firm, Mutation m, CancellationToken ct)
    {
        if (m.Command is not { Type:"action", Action:"通过", Id: { } task }) return null;
        await using var lookup = source.CreateCommand("""
            SELECT i.current_task FROM wf_intake_instance i
            JOIN wf_node n ON (n.release_id,n.node_id)=(i.release_id,i.node_id)
            WHERE i.firm_id=@firm AND i.task_id=@task AND i.ended_at IS NULL
              AND n.properties->>'approvalMode'='all' AND @actor=ANY(i.candidate_ids)
            """);
        lookup.Parameters.AddWithValue("firm",firm);
        lookup.Parameters.AddWithValue("task",task);
        lookup.Parameters.AddWithValue("actor",m.Actor);
        return await lookup.ExecuteScalarAsync(ct) as string;
    }

    public async Task<bool> ExecuteAsync(Guid firm, Mutation m, Func<WorkspaceSnapshot, System.Text.Json.Nodes.JsonObject> apply, CancellationToken ct)
    {
        var task = await CountersignTaskAsync(firm,m,ct);
        var start = System.Diagnostics.Stopwatch.StartNew();
        var retries = 0;
        while (true)
        {
            try
            {
                var result = await TryExecuteAsync(firm,m,apply,task,ct);
                if (result.HasValue) return result.Value;
            }
            catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.DeadlockDetected &&
                m.Command is { Type:"save", Kind:"intake" } && m.ImportBatchId is null && m.Opinion is null)
            {
                // PostgreSQL aborted this transaction, including the number allocation.
                // Retry the whole command with the same request ID and a fresh snapshot.
                if (retries >= 3)
                    throw new ApplicationFault(FaultKind.Conflict,"受案保存冲突，请稍后重试");
                await Task.Delay(Random.Shared.Next(40,120) << retries,ct);
                retries++;
                continue;
            }
            // The previous signature is still being projected by the workflow
            // worker. The transaction and all advisory locks have been released.
            if (start.Elapsed >= CountersignWait)
                throw new ApplicationFault(FaultKind.Conflict,"会签仍在处理中，请刷新后重试");
            await Task.Delay(Random.Shared.Next(60,150),ct);
        }
    }

    // Narrow commands only when all dependencies are known. Reports, imports and
    // commands with cross-ledger invariants still have the complete business view.
    private static string[]? CommandKinds(Mutation m) => m.Command switch
    {
        { Type:"action",Action:"确认阅读" } => [..DirectoryKinds,"notices","events"],
        { Type:"read" } => [..DirectoryKinds,"tasks","events","notices","calendar","loans","projectWork"],
        { Type:"save",Kind:"clients",Send:false } => [..DirectoryKinds,"clients"],
        { Type:"save",Kind:"advisers",Send:false } => [..DirectoryKinds,"clients","advisers"],
        { Type:"save",Kind:"calendar",Send:false } => [..DirectoryKinds,"intake","calendar"],
        { Type:"save",Kind:"office" or "expenses" } c => [..DirectoryKinds,"tasks","intake","projects",c.Kind],
        _ => null
    };

    private static async Task LockCommandAsync(NpgsqlConnection db,Guid firm,Mutation m,CancellationToken ct)
    {
        var c=m.Command;
        // Coordinate with administrative changes. Normal writers take compatible
        // shared locks here, then acquire exclusive locks only on relevant keys.
        bool exclusive=m.Module=="settings" || c?.Action=="删除" || m.ImportBatchId.HasValue;
        await using var guard=new NpgsqlCommand(exclusive
            ? "SELECT pg_advisory_xact_lock(hashtextextended(@firm::text,0))"
            : "SELECT pg_advisory_xact_lock_shared(hashtextextended(@firm::text,0))",db);
        guard.Parameters.AddWithValue("firm",firm);
        await guard.ExecuteNonQueryAsync(ct);
        var keys=new SortedSet<string>(StringComparer.Ordinal) { "request:"+m.Id };
        if (c?.Type!="read" && c?.Action!="确认阅读")
        {
            if (!string.IsNullOrEmpty(c?.Id)) keys.Add("record:"+c.Id);
            if (c?.Values is { } values)
                foreach (var name in new[]{"caseId","contract","receiptId","contractId","projectId"})
                    if (values.TryGetValue(name,out var id) && !string.IsNullOrWhiteSpace(id)) keys.Add("record:"+id);
            if (c?.Lines is { } lines)
                foreach(var line in lines)
                    if (line.TryGetValue("contract",out var id)) keys.Add("record:"+id);
            // A new intake has no record ID to lock yet. Serialize the firm's
            // number allocation before reading the snapshot, as for issued letters.
            if (c is { Type:"save", Kind:"intake" }) keys.Add("series:intake");
            if (c?.Action=="登记签发") keys.Add("series:issued");
            if (c?.Action=="确认档案与领导签字") keys.Add("series:archive");
            if (c?.Action is "核销分摊" or "登记收押" or "登记减免" or "收取归档保证金" or "登记开票" or "登记发票冲销" or "登记付款冲销" or "财务完结归档"
                || c?.Kind is "contracts" or "invoices" or "receipts" or "deposits" or "shares" || c?.Type=="distribute")
                keys.Add("finance:settlement");
        }
        await using var cmd=new NpgsqlCommand("""
            INSERT INTO oa_workspace(firm_id) VALUES(@firm) ON CONFLICT DO NOTHING;
            SELECT pg_advisory_xact_lock(hashtextextended(@firm::text||':'||key,0))
            FROM unnest(@keys::text[]) AS locks(key) ORDER BY key COLLATE "C"
            """,db);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("keys",keys.ToArray());
        await cmd.ExecuteNonQueryAsync(ct);

        // Different rows can still compete for one person's time or one case's archive.
        // Read the target after locking the edited draft, before taking the business snapshot.
        if (c is {Type:"save",Kind:"calendar"})
            await LockTargetAsync(db,firm,c,"person","calendar",ct);
        else if (c is {Type:"save",Kind:"archives",Send:true} or {Type:"action",Action:"提交审批"})
            await LockTargetAsync(db,firm,c,"caseId","archive",ct);
    }

    private static async Task LockTargetAsync(NpgsqlConnection db,Guid firm,BusinessCommand command,
        string field,string scope,CancellationToken ct)
    {
        // A submit action uses the persisted case, regardless of any extra form values.
        string? target = command.Type=="save" ? command.Values?.GetValueOrDefault(field) : null;
        if (target is null && !string.IsNullOrEmpty(command.Id))
        {
            await using var lookup=new NpgsqlCommand(scope=="calendar"
                ? "SELECT person FROM oa_calendar_entry WHERE firm_id=@firm AND id=@id"
                : "SELECT case_id FROM oa_archive_request WHERE firm_id=@firm AND id=@id",db);
            lookup.Parameters.AddWithValue("firm",firm);
            lookup.Parameters.AddWithValue("id",command.Id);
            target=(await lookup.ExecuteScalarAsync(ct)) as string;
        }
        if (string.IsNullOrWhiteSpace(target)) return;
        await using var gate=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended(@key,0))",db);
        gate.Parameters.AddWithValue("key",$"{firm}:{scope}:{target}");
        await gate.ExecuteNonQueryAsync(ct);
    }
}
