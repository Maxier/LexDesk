using System.Text.Json;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Contracts.Configuration;

public sealed record SaveFlowDraft(string? Name, int Revision, FlowGraph? Graph);
public sealed record PreviewFlow(FlowGraph? Graph, decimal Amount, string? CaseType, string[]? RejectedNodes, string? LetterStage = null, string? LetterDeposit = null);
public sealed record PublishFlow(int Revision, bool Intake = false, bool Activate = false);

public sealed class FlowSummary
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public int Revision { get; set; }
    public int Published { get; set; }
    public int IntakeVersion { get; set; }
    public string? Business { get; set; }
    public string? OriginId { get; set; }
    public string? Teams { get; set; }
    public int ActiveVersion { get; set; }
    public bool Dirty { get; set; }
}

public sealed record FlowCatalog(IReadOnlyList<FlowSummary> Flows, IReadOnlyList<NamedOption> Roles, IReadOnlyList<string> BuiltInBusinesses);
public sealed record FlowDraftView(Guid Id, string Name, int Revision, int Published, bool Dirty, JsonElement Graph);
public sealed record FlowVersionView(string Name, int Version, JsonElement Graph, DateTimeOffset PublishedAt);
public sealed record PublishResult(int Version, int Revision);
public sealed record PreviewStep(string Id, string Label, string Kind, string? Branch, int? Candidates, string? ApprovalMode);
public sealed record PreviewResult(IReadOnlyList<PreviewStep> Steps, bool Blocked);
