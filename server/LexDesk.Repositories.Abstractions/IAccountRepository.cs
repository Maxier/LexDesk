using LexDesk.Entities.Identity;
using LexDesk.Contracts.Identity;

namespace LexDesk.Repositories.Abstractions;

public interface IAccountRepository
{
    Task<Account?> FindByUsernameAsync(string normalizedUsername);
    Task<Account?> FindActiveAsync(Guid id, Guid securityStamp);
    Task ReplacePasswordHashAsync(Account account, string newHash);
    Task RotateSecurityStampAsync(Account account);
    Task<List<string>> ListTeamNamesAsync(Account account);
}
