using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
using Microsoft.AspNetCore.Identity;

namespace LexDesk.Api.Identity;

internal sealed class AspNetAccountPasswords : IAccountPasswords
{
    private readonly IPasswordHasher<Account> _hasher;
    private readonly Account _missing = new();

    public AspNetAccountPasswords(IPasswordHasher<Account> hasher)
    {
        _hasher = hasher;
        // Unknown names take the same password verification path as registered accounts.
        _missing.PasswordHash = _hasher.HashPassword(_missing, Guid.NewGuid().ToString("N"));
    }

    public PasswordCheck Verify(Account? account, string password)
    {
        var candidate = account ?? _missing;
        return _hasher.VerifyHashedPassword(candidate, candidate.PasswordHash, password) switch
        {
            PasswordVerificationResult.Success => PasswordCheck.Valid,
            PasswordVerificationResult.SuccessRehashNeeded => PasswordCheck.NeedsRehash,
            _ => PasswordCheck.Failed
        };
    }

    public string Hash(Account account, string password) => _hasher.HashPassword(account, password);
}
