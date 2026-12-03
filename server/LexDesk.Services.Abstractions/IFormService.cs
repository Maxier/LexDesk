using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Services.Abstractions;

public interface IFormService
{
    Task<List<FormComponent>> ComponentsAsync(Account actor);
    Task<List<FormSummary>> FormsAsync(Account actor);
    Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision);
    Task<FormDraft?> FormAsync(Account actor, Guid id);
    Task<FormEdition?> FormVersionAsync(Account actor, Guid id, int version);
    Task<RevisionResult> SaveFormAsync(Account actor, Guid id, SaveFormDraft draft);
    Task<PublishResult> PublishFormAsync(Account actor, Guid id, int revision);
}
