using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Configuration;

internal sealed class DirectoryService(IDirectoryRepository directory, ConfigurationAccess access) : IDirectoryService
{
    public async Task<List<MemberOption>> ListAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, ConfigurationPermissions.ReadDirectory);
        return await directory.ListVisibleMembersAsync(actor);
    }
}
