using System.Text.Json;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IFlowRepository
{
    Task<List<FlowSummary>> ListAsync(Guid firmId);
    Task<bool> DeleteAsync(Account actor, Guid id, int revision);
    Task<List<NamedOption>> ListRolesAsync(Guid firmId);
    Task<FlowDraftView?> ReadDraftAsync(Guid firmId, Guid id);
    Task<FlowVersionView?> ReadVersionAsync(Guid firmId, Guid id, int version);
    Task<FlowGraph?> ReadPendingGraphAsync(Guid firmId, Guid id, int revision);
    Task<bool> SaveDraftAsync(Guid firmId, Guid id, string name, int revision, FlowGraph graph);
    Task ActivateAsync(Guid firmId, Guid id, int version);
    Task<int> PublishAsync(Account actor, Guid id, int revision);
    Task<List<FlowCandidate>> ListCandidatesAsync(Account actor, IEnumerable<Guid> roleIds);
    Task<bool> ReferencesRoleAsync(Guid firmId, Guid roleId);
}
