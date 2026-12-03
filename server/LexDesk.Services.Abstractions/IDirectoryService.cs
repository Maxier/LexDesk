using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Services.Abstractions;

public interface IDirectoryService
{
    Task<List<MemberOption>> ListAsync(Account actor);
}
