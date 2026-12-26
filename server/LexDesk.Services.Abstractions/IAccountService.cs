using LexDesk.Entities.Identity;
using LexDesk.Contracts.Identity;

namespace LexDesk.Services.Abstractions;

public interface IAccountService
{
    Task<Account?> AuthenticateAsync(string username, string password);
    Task<Account?> FindActiveAsync(Guid id, Guid securityStamp, Guid sessionId);
    Task RevokeSessionAsync(Account account, Guid sessionId, DateTimeOffset? expiresAt = null);
    Task RevokeSessionsAsync(Account account);
    Task<bool> ChangePasswordAsync(Account account, string currentPassword, string newPassword);
    Task<AccountProfile> GetProfileAsync(Account account);
    Task<bool> UpdateDetailsAsync(Account account, string displayName, string phone, int revision);
    Task SaveAppearanceAsync(Account account, string mode, bool initial);
}
