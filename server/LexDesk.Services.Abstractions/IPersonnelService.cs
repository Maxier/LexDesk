using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Services.Abstractions;

public interface IPersonnelService
{
    Task<PersonnelCatalog> ListAsync(Account actor);
    Task<PersonnelEntry?> FindAsync(Account actor, Guid id);
    Task<RevisionResult> SaveAsync(Account actor, Guid id, EditPersonnel request);
    Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision);
}
