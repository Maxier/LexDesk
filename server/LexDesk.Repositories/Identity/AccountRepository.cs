using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
using SqlSugar;

namespace LexDesk.Repositories.Identity;

internal sealed class AccountRepository(ISqlSugarClient db) : IAccountRepository
{
    private const string AccountSelect = """
        SELECT id, firm_id AS "FirmId", username, display_name AS "DisplayName",
            password_hash AS "PasswordHash", security_stamp AS "SecurityStamp", enabled,
            office_phone AS phone, appearance, revision
        FROM app_user

        """;

    public async Task<Account?> FindByUsernameAsync(string normalizedUsername) =>
        (await db.Ado.SqlQueryAsync<Account>(AccountSelect + "WHERE username=@normalizedUsername",
            new { normalizedUsername })).FirstOrDefault();

    public async Task<Account?> FindActiveAsync(Guid id, Guid securityStamp, Guid sessionId) =>
        (await db.Ado.SqlQueryAsync<Account>(AccountSelect + """
            WHERE id=@id AND enabled AND security_stamp=@securityStamp
              AND NOT EXISTS (SELECT FROM revoked_session WHERE user_id=@id AND session_id=@sessionId)
            """, new { id, securityStamp,sessionId })).FirstOrDefault();

    public Task RevokeSessionAsync(Account account, Guid sessionId, DateTimeOffset? expiresAt) =>
        db.Ado.ExecuteCommandAsync("""
            WITH cleanup AS (DELETE FROM revoked_session WHERE discard_after<now())
            INSERT INTO revoked_session(user_id,session_id,discard_after)
            VALUES(@Id,@sessionId,coalesce(CAST(@expiresAt AS timestamptz),now()+interval '1 day'))
            ON CONFLICT DO NOTHING
            """,new { account.Id, sessionId, expiresAt = expiresAt?.UtcDateTime });

    public Task ReplacePasswordHashAsync(Account account, string newHash) =>
        db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET password_hash=@newHash WHERE id=@Id AND password_hash=@PasswordHash
            """, new { account.Id, account.PasswordHash, newHash });

    public async Task<bool> ChangePasswordAsync(Account account, string newHash) =>
        await db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET password_hash=@newHash, security_stamp=@nextStamp, revision=revision+1
            WHERE id=@Id AND firm_id=@FirmId AND enabled AND security_stamp=@SecurityStamp AND password_hash=@PasswordHash
            """, new { account.Id, account.FirmId, account.SecurityStamp, account.PasswordHash, newHash, nextStamp = Guid.NewGuid() }) == 1;

    public Task RotateSecurityStampAsync(Account account) =>
        db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET security_stamp=@nextStamp WHERE id=@Id AND security_stamp=@SecurityStamp
            """, new { account.Id, account.SecurityStamp, nextStamp = Guid.NewGuid() });

    public Task<List<string>> ListTeamNamesAsync(Account account) =>
        db.Ado.SqlQueryAsync<string>("""
            SELECT t.name FROM team_member m JOIN team t ON t.id=m.team_id AND t.firm_id=m.firm_id
            WHERE m.firm_id=@FirmId AND m.user_id=@Id ORDER BY t.name
            """, new { account.FirmId, account.Id });

    public async Task<bool> UpdateDetailsAsync(Account account, string displayName, string phone, int revision) =>
        await db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET display_name=@displayName, office_phone=@phone, revision=revision+1
            WHERE id=@Id AND firm_id=@FirmId AND enabled AND revision=@revision
            """, new { account.Id, account.FirmId, displayName, phone, revision }) == 1;

    public Task SaveAppearanceAsync(Account account, string mode, bool initial) =>
        db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET appearance=CASE WHEN @initial THEN COALESCE(appearance,@mode) ELSE @mode END WHERE id=@Id AND firm_id=@FirmId AND enabled
            """, new { account.Id, account.FirmId, mode, initial });
}
