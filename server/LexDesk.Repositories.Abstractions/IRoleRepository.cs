using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IRoleRepository
{
    Task<List<FirmRole>> ListAsync(Guid firmId);
    Task<FirmRole?> FindAsync(Guid firmId, Guid id);
    Task<List<MemberOption>> ListMembersAsync(Guid firmId);
    Task<List<NamedOption>> ListTeamsAsync(Guid firmId);
    Task<bool> NameExistsAsync(Guid firmId, Guid exceptId, string name);
    Task<int> CountMembersAsync(Guid firmId, Guid[] memberIds);
    Task<int> CountTeamsAsync(Guid firmId, Guid[] teamIds);
    Task<bool> SaveAsync(Guid firmId, FirmRole role);
    Task<bool> DeleteAsync(Guid firmId, Guid id, int revision);
    Task<bool> HasActiveRoleManagerAsync(Guid firmId);
}
