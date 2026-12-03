using System.Text.Json;
using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

internal sealed partial class FlowRepository(ISqlSugarClient db) : IFlowRepository
{
    public Task<List<FlowSummary>> ListAsync(Guid firmId) =>
        db.Ado.SqlQueryAsync<FlowSummary>("""
            SELECT t.id,t.name,t.revision,t.published,t.dirty,t.graph->>'originId' AS "OriginId",t.graph->>'teams' AS "Teams",
              coalesce(t.graph->>'business',r.business) AS "Business",coalesce(r.version,0) AS "ActiveVersion",
              CASE WHEN r.business='受案' THEN r.version ELSE 0 END AS "IntakeVersion"
            FROM flow_template t LEFT JOIN LATERAL (SELECT wr.business,wr.version FROM wf_business_binding b
              JOIN wf_release wr ON wr.id=b.release_id WHERE b.firm_id=t.firm_id AND wr.flow_id=t.id ORDER BY wr.version DESC LIMIT 1) r ON true
            WHERE t.firm_id=@firmId AND t.deleted_at IS NULL ORDER BY coalesce(r.version,0) DESC,t.name,t.id
            """, new { firmId });

    public Task<List<NamedOption>> ListRolesAsync(Guid firmId) =>
        db.Ado.SqlQueryAsync<NamedOption>("""
            SELECT id,name,enabled,business_key AS "BusinessKey" FROM wf_role_catalog WHERE firm_id=@firmId ORDER BY name
            """, new { firmId });

    public Task<FlowDraftView?> ReadDraftAsync(Guid firmId, Guid id) =>
        ReadJsonAsync<FlowDraftView>("""
            SELECT jsonb_build_object('id',id,'name',name,'revision',revision,'published',published,'dirty',dirty,'graph',graph)::text
            FROM flow_template WHERE firm_id=@firmId AND id=@id AND deleted_at IS NULL
            """, new { firmId, id });

    public Task<FlowVersionView?> ReadVersionAsync(Guid firmId, Guid id, int version) =>
        ReadJsonAsync<FlowVersionView>("""
            SELECT jsonb_build_object('name',name,'version',version,'graph',graph,'publishedAt',published_at)::text
            FROM flow_version WHERE firm_id=@firmId AND flow_id=@id AND version=@version
            """, new { firmId, id, version });

    public Task<FlowGraph?> ReadPendingGraphAsync(Guid firmId, Guid id, int revision) =>
        ReadJsonAsync<FlowGraph>("""
            SELECT graph::text FROM flow_template WHERE id=@id AND firm_id=@firmId AND revision=@revision AND dirty AND deleted_at IS NULL
            """, new { firmId, id, revision });

    private async Task<T?> ReadJsonAsync<T>(string sql, object parameters) where T : class
    {
        var value = await db.Ado.GetStringAsync(sql, parameters);
        return string.IsNullOrEmpty(value) ? null : JsonSerializer.Deserialize<T>(value, JsonDefaults.Web);
    }

    public async Task<bool> SaveDraftAsync(Guid firmId, Guid id, string name, int revision, FlowGraph graph)
    {
        var args = new { id, firmId, name, revision, graph = JsonSerializer.Serialize(graph, JsonDefaults.Web) };
        var updated = revision == 0
            ? await db.Ado.ExecuteCommandAsync("""
                INSERT INTO flow_template(id,firm_id,name,graph) VALUES(@id,@firmId,@name,CAST(@graph AS jsonb))
                ON CONFLICT DO NOTHING
                """, args)
            : await db.Ado.ExecuteCommandAsync("""
                UPDATE flow_template SET name=@name,graph=CAST(@graph AS jsonb),dirty=true,revision=revision+1
                WHERE id=@id AND firm_id=@firmId AND revision=@revision AND deleted_at IS NULL
                  AND (graph->>'business' IS NULL OR graph->>'business'=CAST(@graph AS jsonb)->>'business')
                  AND (graph->>'originId') IS NOT DISTINCT FROM (CAST(@graph AS jsonb)->>'originId')
                """, args);
        return updated == 1;
    }

    public Task ActivateAsync(Guid firmId, Guid id, int version) =>
        db.Ado.ExecuteCommandAsync("SELECT wf_activate(@firmId,@id,@version)", new { firmId, id, version });

    public Task<int> PublishAsync(Account actor, Guid id, int revision) =>
        db.Ado.GetIntAsync("""
            WITH updated AS (
                UPDATE flow_template SET published=published+1,revision=revision+1,dirty=false
                WHERE id=@id AND firm_id=@FirmId AND revision=@revision AND dirty AND deleted_at IS NULL
                RETURNING firm_id,id,published,name,graph
            )
            INSERT INTO flow_version(firm_id,flow_id,version,name,graph,published_by)
            SELECT firm_id,id,published,name,graph,@actor FROM updated RETURNING version
            """, new { id, actor.FirmId, actor = actor.Id, revision });

    public Task<List<FlowCandidate>> ListCandidatesAsync(Account actor, IEnumerable<Guid> roleIds) =>
        db.Ado.SqlQueryAsync<FlowCandidate>("""
            SELECT r.id AS "RoleId",m.user_id AS "UserId",EXISTS (
                SELECT 1 FROM team_member applicant JOIN team_member peer
                ON peer.team_id=applicant.team_id AND peer.firm_id=applicant.firm_id
                WHERE applicant.firm_id=@FirmId AND applicant.user_id=@Id AND peer.user_id=m.user_id
            ) AS "SameTeam"
            FROM wf_role_catalog r JOIN wf_role_users m ON m.role_id=r.id AND m.firm_id=r.firm_id
            JOIN app_user u ON u.id=m.user_id AND u.firm_id=m.firm_id AND u.enabled
            WHERE r.firm_id=@FirmId AND r.enabled
            AND r.id IN (SELECT jsonb_array_elements_text(CAST(@roles AS jsonb))::uuid)
            """, new { actor.FirmId, actor.Id, roles = JsonSerializer.Serialize(roleIds) });

    public async Task<bool> ReferencesRoleAsync(Guid firmId, Guid roleId) =>
        await db.Ado.GetIntAsync("""
            SELECT CASE WHEN EXISTS (
                SELECT 1 FROM (
                    SELECT graph FROM flow_template WHERE firm_id=@firmId AND deleted_at IS NULL
                    UNION ALL
                    SELECT v.graph FROM flow_template t JOIN flow_version v
                        ON v.firm_id=t.firm_id AND v.flow_id=t.id AND v.version=t.published
                    WHERE t.firm_id=@firmId AND t.deleted_at IS NULL
                    UNION ALL SELECT v.graph FROM wf_release wr JOIN flow_version v ON v.flow_id=wr.flow_id AND v.version=wr.version
                    WHERE wr.firm_id=@firmId AND (EXISTS(SELECT FROM wf_current_business_binding b WHERE b.release_id=wr.id)
                      OR EXISTS(SELECT FROM wf_intake_instance i WHERE i.release_id=wr.id AND i.ended_at IS NULL))
                ) AS templates
                CROSS JOIN LATERAL jsonb_array_elements(templates.graph->'nodes') AS node(data)
                WHERE node.data->>'kind'='approval'
                AND (lower(node.data->>'fallbackRoleId')=@roleKey OR CASE WHEN jsonb_typeof(node.data->'roleIds')='array'
                    THEN jsonb_exists(node.data->'roleIds',@roleKey)
                    ELSE lower(node.data->>'roleId')=@roleKey END)
            ) THEN 1 ELSE 0 END
            """, new { firmId, roleKey = roleId.ToString() }) == 1;

    public async Task<bool> DeleteAsync(Account actor, Guid id, int revision) =>
        await db.Ado.GetIntAsync("""
            WITH retired AS (
                UPDATE flow_template SET deleted_at=now(),revision=revision+1
                WHERE firm_id=@FirmId AND id=@id AND revision=@revision AND deleted_at IS NULL
                RETURNING graph->>'originId' AS origin
            ), legacy AS (
                UPDATE oa_approval_definition d SET status='已删除',extra_fields=d.extra_fields ||
                  jsonb_build_object('deletedBy',@user::text,'deletedAt',now(),'previousStatus',d.status)
                FROM retired WHERE d.firm_id=@FirmId AND d.id=retired.origin AND d.status<>'已删除'
            ) SELECT count(*)::int FROM retired
            """,new {actor.FirmId,id,revision,user=actor.Id}) == 1;
}
