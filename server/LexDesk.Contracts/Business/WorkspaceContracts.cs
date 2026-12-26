using System.Text.Json;
using System.Text.Json.Nodes;
namespace LexDesk.Contracts.Business;

public sealed record FormInput(string ReleaseId, Dictionary<string,JsonElement> Answers);
public sealed record BusinessCommand(string Type, string? Kind, string? Id, string? Action,
    Dictionary<string, string>? Values, bool Send, List<Dictionary<string, string>>? Lines, FormInput? Form = null, Dictionary<string,string>? Original = null);
public sealed record CommandRequest(Guid RequestId, BusinessCommand Command);
public sealed record ApprovalPerson(string Id, string Name);
public sealed record ApprovalStep(string Id, string Name, string Mode, bool Alternate, ApprovalPerson[] People);
public sealed record SubmissionPlan(string Name, int Version, List<ApprovalStep> Nodes, string? ReleaseId = null);
public sealed record WorkspaceView(string FirmName, JsonElement Store);
public sealed record LedgerPage(WorkspaceSnapshot Snapshot,int Current,int Total,int Count);
public sealed record WorkspaceSnapshot(string FirmName, JsonObject Store, string Directory, string Delivered, string? ReadPoint = null);
public sealed record OperationsHealth(bool WorkerOnline, bool StorageOnline, long Waiting, long Suspended,
    DateTime? LastSuccess, DateTime? OldestWaiting);
public sealed record CommandProgress(Guid RequestId, string Status, string? RecordId, string? Message);
public sealed record Mutation(Guid Id, Guid Actor, string Fingerprint, string Module, string Operation, Guid? ImportBatchId = null,
    OpinionOutput? Opinion = null, BusinessCommand? Command = null);
public sealed record AttachmentFile(Guid Id, string Filename, string MediaType, Stream Contents);
public sealed record SealEntry(Guid Id, string Name, string Category, bool Enabled, int Revision, DateTime UpdatedAt, bool OpinionDefault);
public sealed record PendingOpinionApproval(string SourceId, string? EngineTask);
public sealed record OpinionOutput(StoredFile File, StampOrigin Origin, string Placement, string? EngineTask = null);
public sealed record OpinionPosition(string Source, Guid SealId, int Revision, int Page, double Left, double Top, double Width, double Height, string PageHash);
public sealed record SealImage(SealEntry Entry, string Key, string MediaType);
public sealed record SealUpload(string Key, string MediaType, byte[] Contents);
public sealed record StampOrigin(string RecordId, Guid OriginalId, SealImage Seal);
public sealed record StoredFile(Guid Id, string Filename, string MediaType, byte[] Contents);
