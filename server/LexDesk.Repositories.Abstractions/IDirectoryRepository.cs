using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IDirectoryRepository
{
    Task<List<MemberOption>> ListVisibleMembersAsync(Account actor);
}
