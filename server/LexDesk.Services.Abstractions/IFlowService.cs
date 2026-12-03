using System.Text.Json;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Services.Abstractions;

public interface IFlowService
{
    Task<FlowCatalog> ListAsync(Account actor);
    Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision);
    Task<FlowDraftView?> ReadDraftAsync(Account actor, Guid id);
    Task<FlowVersionView?> ReadVersionAsync(Account actor, Guid id, int version);
    Task<RevisionResult> SaveDraftAsync(Account actor, Guid id, SaveFlowDraft request);
    Task<PublishResult> PublishAsync(Account actor, Guid id, int revision, bool activate);
    Task<PreviewResult> PreviewAsync(Account actor, PreviewFlow request);
}
