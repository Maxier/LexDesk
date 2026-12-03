using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Services.Abstractions;

public interface IRoleService
{
    Task<RoleCatalog> ListAsync(Account actor);
    Task<FirmRole?> FindAsync(Account actor, Guid id);
    Task<RevisionResult> SaveAsync(Account actor, Guid id, EditRole request);
    Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision);
}
