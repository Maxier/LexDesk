using LexDesk.Contracts.Configuration;
using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Identity;

internal sealed class AccountService(IAccountRepository accounts, IConfigurationRepository configuration,
    IAccountPasswords passwords) : IAccountService
{
    public async Task<Account?> AuthenticateAsync(string username, string password)
    {
        var account = await accounts.FindByUsernameAsync(username.Trim().ToLowerInvariant());
        var result = passwords.Verify(account, password);
        if (account is null || !account.Enabled || result == PasswordCheck.Failed) return null;

        if (result == PasswordCheck.NeedsRehash)
            await accounts.ReplacePasswordHashAsync(account, passwords.Hash(account, password));
        return account;
    }

    public Task<Account?> FindActiveAsync(Guid id, Guid securityStamp) => accounts.FindActiveAsync(id, securityStamp);

    public Task RevokeSessionsAsync(Account account) => accounts.RotateSecurityStampAsync(account);

    public async Task<AccountProfile> GetProfileAsync(Account account)
    {
        var teams = await accounts.ListTeamNamesAsync(account);
        var permissions = await configuration.ListPermissionsAsync(account);
        return new AccountProfile(account.Id, account.DisplayName, account.FirmId, teams, permissions);
    }
}
