using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
using SqlSugar;

namespace LexDesk.Repositories.Identity;

internal sealed class AccountRepository(ISqlSugarClient db) : IAccountRepository
{
    private const string AccountSelect = """
        SELECT id, firm_id AS "FirmId", username, display_name AS "DisplayName",
            password_hash AS "PasswordHash", security_stamp AS "SecurityStamp", enabled
        FROM app_user

        """;

    public async Task<Account?> FindByUsernameAsync(string normalizedUsername) =>
        (await db.Ado.SqlQueryAsync<Account>(AccountSelect + "WHERE username=@normalizedUsername",
            new { normalizedUsername })).FirstOrDefault();

    public async Task<Account?> FindActiveAsync(Guid id, Guid securityStamp) =>
        (await db.Ado.SqlQueryAsync<Account>(AccountSelect + "WHERE id=@id AND enabled AND security_stamp=@securityStamp",
            new { id, securityStamp })).FirstOrDefault();

    public Task ReplacePasswordHashAsync(Account account, string newHash) =>
        db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET password_hash=@newHash WHERE id=@Id AND password_hash=@PasswordHash
            """, new { account.Id, account.PasswordHash, newHash });

    public Task RotateSecurityStampAsync(Account account) =>
        db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET security_stamp=@nextStamp WHERE id=@Id AND security_stamp=@SecurityStamp
            """, new { account.Id, account.SecurityStamp, nextStamp = Guid.NewGuid() });

    public Task<List<string>> ListTeamNamesAsync(Account account) =>
        db.Ado.SqlQueryAsync<string>("""
            SELECT t.name FROM team_member m JOIN team t ON t.id=m.team_id AND t.firm_id=m.firm_id
            WHERE m.firm_id=@FirmId AND m.user_id=@Id ORDER BY t.name
            """, new { account.FirmId, account.Id });
}
