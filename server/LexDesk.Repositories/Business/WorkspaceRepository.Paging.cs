using System.Data;
using System.Text.Json.Nodes;
using LexDesk.Contracts.Business;
using Npgsql;

namespace LexDesk.Repositories.Business;

internal sealed partial class WorkspaceRepository
{
    // Only use this path for filters whose semantics match the shared ledger rules.
    // Reports, full-text search and exports still use the full projection.
    public async Task<LedgerPage?> LedgerPageAsync(Guid firm,Guid actor,Dictionary<string,string> filters,
        Func<WorkspaceSnapshot,JsonObject> scope,CancellationToken ct)
    {
        string Filter(string name,string fallback="") => filters.GetValueOrDefault(name,fallback);
        string page=Filter("page");
        string? table=page switch {
            "intake" or "cases"=>"oa_case", "clients"=>"oa_client", "advisers"=>"oa_adviser_agreement",
            "calendar"=>"oa_calendar_entry", "library"=>"oa_library_document", _=>null };
        if(table is null || Filter("intent")!="list" ||
            filters.Any(pair=>pair.Value!="" && pair.Key is not ("intent" or "page" or "pageSize" or "current" or "status" or "team" or "scope" or "type" or "from" or "to")) ||
            Filter("scope") is not ("" or "授权范围" or "我的团队") ||
            !int.TryParse(Filter("pageSize","8"),out var size) || size is <1 or >100 ||
            !int.TryParse(Filter("current","1"),out var current) || current<1) return null;

        await using var db=await source.OpenConnectionAsync(ct);
        await using var tx=await db.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
        var directory=await Read(db,firm,ct,kinds:DirectoryKinds);
        var access=scope(directory);
        // All interpolated fragments below are fixed by this switch. No user SQL.
        string visibility=page switch {
            "intake" or "cases"=>"""
                (owner_id=@user OR (status NOT IN ('草稿','已撤回','待补正') AND
                 (lawyer=@user OR @user=ANY(string_to_array(assistants,'、')) OR
                  (secret IS DISTINCT FROM '密案' AND (@full OR (@group AND team_id=ANY(@teams)))))))
                """,
            "calendar"=>"(owner_id=@user OR person=@user OR @full)",
            // canSee grants shared library access after the menu check in scope().
            "library"=>"true",
            _=>"(owner_id=@user OR @full OR (@group AND team_id=ANY(@teams)))"
        };
        var day=page switch { "calendar"=>"coalesce(day,record_date)", "cases"=>"coalesce(approved,record_date)", _=>"record_date" };
        var type=page=="advisers"?"''":"type";
        string extra=page=="cases" ? "AND coalesce(\"caseNo\",'')<>''" : "";
        string team=Filter("team");
        if(team=="@personal" && page is "intake" or "cases") {extra+=" AND coalesce(team_id,'')=''";team="";}
        await using var cmd=new NpgsqlCommand($"""
            WITH visible AS MATERIALIZED (
                SELECT id,record_date FROM {table}
                WHERE firm_id=@firm AND status<>'已删除' AND {visibility} {extra}
                  AND (@status='' OR status=@status) AND (@team='' OR team_id=@team)
                  AND (@type='' OR {type}=@type) AND (NOT @mine OR team_id=ANY(@teams))
                  AND (@start='' OR {day}::text>=@start) AND (@end='' OR {day}::text<=@end)
            ), totals AS (SELECT count(*)::int total FROM visible),
            bounds AS (SELECT total,least(@current,greatest(1,(total+@size-1)/@size)) AS pos FROM totals)
            SELECT total,pos,ARRAY(SELECT id FROM visible ORDER BY record_date DESC,id DESC
                LIMIT @size OFFSET (SELECT (pos-1)*@size FROM bounds)) FROM bounds
            """,db);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("user",actor.ToString());
        cmd.Parameters.AddWithValue("teams",access["teams"]!.AsArray().Select(x=>x!.ToString()).ToArray());
        cmd.Parameters.AddWithValue("full",access["all"]!.GetValue<bool>());
        cmd.Parameters.AddWithValue("group",access["team"]!.GetValue<bool>());
        cmd.Parameters.AddWithValue("mine",Filter("scope")=="我的团队");
        cmd.Parameters.AddWithValue("status",Filter("status"));
        cmd.Parameters.AddWithValue("type",Filter("type"));
        cmd.Parameters.AddWithValue("team",team);
        cmd.Parameters.AddWithValue("start",Filter("from"));
        cmd.Parameters.AddWithValue("end",Filter("to"));
        cmd.Parameters.AddWithValue("current",current);
        cmd.Parameters.AddWithValue("size",size);
        int total; string[] ids;
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            await reader.ReadAsync(ct);
            total=reader.GetInt32(0); current=reader.GetInt32(1); ids=reader.GetFieldValue<string[]>(2);
        }
        int count=ids.Length;
        if(page=="cases" && count>0)
        {
            await using var related=new NpgsqlCommand("""
                SELECT id FROM oa_contract_installment WHERE firm_id=@firm AND case_id=ANY(@cases)
                UNION SELECT a.receipt_id FROM oa_receipt_allocation a JOIN oa_contract_installment c
                    ON c.firm_id=a.firm_id AND c.id=a.contract_id WHERE a.firm_id=@firm AND c.case_id=ANY(@cases)
                UNION SELECT id FROM oa_deposit_entry WHERE firm_id=@firm AND case_id=ANY(@cases)
                UNION SELECT id FROM oa_deposit_refund WHERE firm_id=@firm AND case_id=ANY(@cases)
                UNION SELECT id FROM oa_invoice_request WHERE firm_id=@firm AND case_id=ANY(@cases)
                UNION SELECT id FROM oa_historical_entry WHERE firm_id=@firm AND case_id=ANY(@cases)
                UNION SELECT id FROM oa_adviser_agreement WHERE firm_id=@firm AND exempt='是'
                """,db);
            related.Parameters.AddWithValue("firm",firm);
            related.Parameters.AddWithValue("cases",ids);
            var selected=ids.ToList();
            await using var reader=await related.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct)) selected.Add(reader.GetString(0));
            ids=selected.ToArray();
        }
        var snapshot=await Read(db,firm,ct,kinds:DirectoryKinds,ids:ids);
        return new(snapshot,current,total,count);
    }
}
