using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IFormRepository
{
    Task<List<FormComponent>> ComponentsAsync();
    Task<List<FormSummary>> FormsAsync(Guid firmId);
    Task<bool> DeleteAsync(Account actor, Guid id, int revision);
    Task<FormDraft?> FormAsync(Guid firmId, Guid id);
    Task<FormEdition?> FormVersionAsync(Guid firmId, Guid id, int version);
    Task<bool> SaveFormAsync(Account actor, Guid id, SaveFormDraft draft);
    Task CacheBoundEditionAsync(Guid firmId, Guid id, FormEdition edition);
    Task<int> PublishFormAsync(Account actor, Guid id, int revision);
}
