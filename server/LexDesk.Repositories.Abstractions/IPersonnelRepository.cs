using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IPersonnelRepository
{
    Task<List<PersonnelEntry>> ListAsync(Guid firmId);
    Task<PersonnelEntry?> FindAsync(Guid firmId, Guid id);
    Task<bool> UsernameExistsAsync(Guid exceptId, string username);
    Task<bool> SaveAsync(Guid firmId, PersonnelEntry person, string? passwordHash);
    Task<bool> DeleteAsync(Guid firmId, Guid id, int revision);
}
