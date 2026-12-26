using LexDesk.Entities.Identity;
using LexDesk.Contracts.Identity;

namespace LexDesk.Repositories.Abstractions;

public interface IAccountRepository
{
    Task<Account?> FindByUsernameAsync(string normalizedUsername);
    Task<Account?> FindActiveAsync(Guid id, Guid securityStamp, Guid sessionId);
    Task RevokeSessionAsync(Account account, Guid sessionId, DateTimeOffset? expiresAt);
    Task ReplacePasswordHashAsync(Account account, string newHash);
    Task<bool> ChangePasswordAsync(Account account, string newHash);
    Task RotateSecurityStampAsync(Account account);
    Task<List<string>> ListTeamNamesAsync(Account account);
    Task<bool> UpdateDetailsAsync(Account account, string displayName, string phone, int revision);
    Task SaveAppearanceAsync(Account account, string mode, bool initial);
}
