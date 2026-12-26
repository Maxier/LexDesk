using LexDesk.Contracts.Business;
using System.Text.Json.Nodes;
namespace LexDesk.Repositories.Abstractions;

public interface IWorkspaceRepository
{
    Task<LedgerPage?> LedgerPageAsync(Guid firm,Guid actor,Dictionary<string,string> filters,Func<WorkspaceSnapshot,JsonObject> scope,CancellationToken ct);
    Task<WorkspaceSnapshot> ReadAsync(Guid firm, CancellationToken ct, Guid? actor = null);
    Task<PendingOpinionApproval?> OpinionApprovalToIssueAsync(Guid firm, Guid actor, Guid request, string task, CancellationToken ct);
    Task<JsonArray> ConfigurationAuditAsync(Guid firm, CancellationToken ct);
    Task<SubmissionPlan?> PreviewAsync(Guid firm, Func<WorkspaceSnapshot, JsonObject> apply, CancellationToken ct);
    Task<JsonObject> ProgressAsync(Guid firm, string instance, Func<WorkspaceSnapshot, Task<string[]>> visible, CancellationToken ct);
    Task<CommandProgress> CommandAsync(Guid firm, Guid actor, Guid id, CancellationToken ct);
    Task<bool> ExecuteAsync(Guid firm, Mutation mutation, Func<WorkspaceSnapshot, JsonObject> apply, CancellationToken ct);
    Task UploadAsync(Guid firm, Guid actor, AttachmentFile file, CancellationToken ct, StampOrigin? stamp = null);
    Task<AttachmentFile?> DownloadAsync(Guid firm, Guid id, Guid actor, bool linked, CancellationToken ct);
}

public interface IWorkspaceCache
{
    Task<string?> GetAsync(string key);
    Task SetAsync(string key, string value);
}

public interface IBusinessOutbox
{
    Task<Guid?> NextAsync(CancellationToken ct);
    Task PublishedAsync(Guid id, CancellationToken ct);
    Task<WorkspaceAudience?> DeliverAsync(Guid id, CancellationToken ct);
    Task PushedAsync(Guid id, CancellationToken ct);
}

public sealed record WorkspaceAudience(Guid FirmId, Guid[] UserIds);

public interface IWorkspaceNotifier
{
    Task ChangedAsync(WorkspaceAudience audience, CancellationToken ct);
}
