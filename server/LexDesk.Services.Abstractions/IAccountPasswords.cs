using LexDesk.Entities.Identity;
using LexDesk.Contracts.Identity;

namespace LexDesk.Services.Abstractions;

public interface IAccountPasswords
{
    PasswordCheck Verify(Account? account, string password);
    string Hash(Account account, string password);
}
