using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

internal sealed class ConfigurationRepository(ISqlSugarClient db) : IConfigurationRepository
{
    public Task<List<string>> ListPermissionsAsync(Account actor) =>
        db.Ado.SqlQueryAsync<string>("""
            SELECT DISTINCT jsonb_array_elements_text(r.permissions) FROM firm_role r
            JOIN role_member m ON m.role_id=r.id AND m.firm_id=r.firm_id
            JOIN app_user u ON u.id=m.user_id AND u.firm_id=m.firm_id
            WHERE r.firm_id=@FirmId AND m.user_id=@Id AND r.enabled AND u.enabled AND u.security_stamp=@SecurityStamp
            """, new { actor.FirmId, actor.Id, actor.SecurityStamp });

    public async Task<T> InFirmWriteTransactionAsync<T>(Guid firmId, Func<Task<T>> operation)
    {
        await db.Ado.BeginTranAsync();
        try
        {
            await db.Ado.ExecuteCommandAsync("SELECT pg_advisory_xact_lock(hashtextextended(@key,0))",
                new { key = firmId.ToString() });
            var result = await operation();
            await db.Ado.CommitTranAsync();
            return result;
        }
        catch
        {
            await db.Ado.RollbackTranAsync();
            throw;
        }
    }

    public async Task RecordChangeAsync(Account actor, string action, Guid targetId, int revision,
        Dictionary<string,string>? before = null, Dictionary<string,string>? after = null)
    {
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO configuration_audit(firm_id,actor_id,actor_name,action,target_id,revision,before_values,after_values)
            VALUES (@FirmId,@Id,@DisplayName,@action,@targetId,@revision,CAST(@prior AS jsonb),CAST(@next AS jsonb))
            """, new { actor.FirmId, actor.Id, actor.DisplayName, action, targetId, revision,
                prior = System.Text.Json.JsonSerializer.Serialize(before), next = System.Text.Json.JsonSerializer.Serialize(after) });
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO oa_workspace(firm_id,revision) VALUES(@FirmId,1)
            ON CONFLICT(firm_id) DO UPDATE SET revision=oa_workspace.revision+1
            """,new { actor.FirmId });
    }
}
