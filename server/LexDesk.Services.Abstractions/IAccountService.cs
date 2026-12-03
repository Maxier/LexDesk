using LexDesk.Entities.Identity;
using LexDesk.Contracts.Identity;

namespace LexDesk.Services.Abstractions;

public interface IAccountService
{
    Task<Account?> AuthenticateAsync(string username, string password);
    Task<Account?> FindActiveAsync(Guid id, Guid securityStamp);
    Task RevokeSessionsAsync(Account account);
    Task<AccountProfile> GetProfileAsync(Account account);
}
