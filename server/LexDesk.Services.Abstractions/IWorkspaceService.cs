using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;
namespace LexDesk.Services.Abstractions;

public interface IWorkspaceService
{
    Task<WorkspaceView> ReadAsync(Account actor, CancellationToken ct);
    Task<System.Text.Json.JsonElement> QueryAsync(Account actor, string module, Dictionary<string, string> filters, CancellationToken ct);
    Task<StoredFile> ExportAsync(Account actor, string module, Dictionary<string,string> filters, CancellationToken ct);
    Task<CommandProgress> CommandAsync(Account actor, Guid id, CancellationToken ct);
    Task<CommandProgress?> ExecuteAsync(Account actor, string module, CommandRequest request, CancellationToken ct);
    Task<SubmissionPlan?> PreviewAsync(Account actor, string module, BusinessCommand command, CancellationToken ct);
    Task<System.Text.Json.Nodes.JsonObject> ProgressAsync(Account actor, string instance, CancellationToken ct);
    Task<string> UploadAsync(Account actor, string name, string mediaType, Stream contents, long length, CancellationToken ct);
    Task<AttachmentFile> DownloadAsync(Account actor, Guid id, CancellationToken ct);
}
public interface IReadinessService
{
    Task<OperationsHealth> OperationsAsync(CancellationToken ct);
    Task<bool> IsReadyAsync(CancellationToken ct);
}
