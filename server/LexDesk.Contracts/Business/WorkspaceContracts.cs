using System.Text.Json;
using System.Text.Json.Nodes;
namespace LexDesk.Contracts.Business;

public sealed record FormInput(string ReleaseId, Dictionary<string,JsonElement> Answers);
public sealed record BusinessCommand(string Type, string? Kind, string? Id, string? Action,
    Dictionary<string, string>? Values, bool Send, List<Dictionary<string, string>>? Lines, FormInput? Form = null);
public sealed record CommandRequest(Guid RequestId, string Revision, BusinessCommand Command);
public sealed record ApprovalPerson(string Id, string Name);
public sealed record ApprovalStep(string Id, string Name, string Mode, bool Alternate, ApprovalPerson[] People);
public sealed record SubmissionPlan(string Name, int Version, List<ApprovalStep> Nodes, string? ReleaseId = null);
public sealed record WorkspaceHeader(string Revision, string FirmName);
public sealed record WorkspaceView(string Revision, string FirmName, JsonElement Store);
public sealed record WorkspaceSnapshot(string Revision, string FirmName, JsonObject Store, string Directory, string Delivered);
public sealed record Mutation(Guid Id, Guid Actor, string Fingerprint, string Module, string Operation, string? ExpectedRevision, Guid? ImportBatchId = null);
public sealed record AttachmentFile(Guid Id, string Filename, string MediaType, Stream Contents);
public sealed record SealEntry(Guid Id, string Name, string Category, bool Enabled, int Revision, DateTime UpdatedAt);
public sealed record SealImage(SealEntry Entry, string Key, string MediaType);
public sealed record SealUpload(string Key, string MediaType, byte[] Contents);
public sealed record StampOrigin(string RecordId, Guid OriginalId, SealImage Seal);
public sealed record StoredFile(Guid Id, string Filename, string MediaType, byte[] Contents);
