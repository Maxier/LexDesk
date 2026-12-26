using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using static LexDesk.Contracts.Configuration.ConfigurationPermissions;

namespace LexDesk.Services.Configuration;

internal sealed partial class FlowService(IFlowRepository flows, IFormRepository forms, IConfigurationRepository configuration,
    ConfigurationAccess access) : IFlowService
{
    public async Task<FlowCatalog> ListAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        var templates = await flows.ListAsync(actor.FirmId);
        var roles = await flows.ListRolesAsync(actor.FirmId);
        return new FlowCatalog(templates, roles, FlowGraph.BuiltInBusinesses);
    }

    public async Task<FlowDraftView?> ReadDraftAsync(Account actor, Guid id)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await flows.ReadDraftAsync(actor.FirmId, id);
    }

    public async Task<FlowVersionView?> ReadVersionAsync(Account actor, Guid id, int version)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await flows.ReadVersionAsync(actor.FirmId, id, version);
    }

    public Task<RevisionResult> SaveDraftAsync(Account actor, Guid id, SaveFlowDraft request) =>
        access.WriteAsync(actor, async () =>
        {
            var name = ConfigurationAccess.ValidateName(request.Name);
            if (request.Graph is null || request.Revision < 0)
                throw new ApplicationFault(FaultKind.InvalidInput, "缺少流程图或版本号。");
            request.Graph.CheckDraft();
            CheckFormSource(request.Graph);
            if (request.Graph.FormId is Guid formId && await forms.FormAsync(actor.FirmId,formId) is null)
                throw new ApplicationFault(FaultKind.InvalidInput,"绑定的表单已不可用，请重新选择。");
            if (!await flows.SaveDraftAsync(actor.FirmId, id, name, request.Revision, request.Graph))
                throw ConfigurationAccess.RevisionConflict();

            var revision = request.Revision + 1;
            await configuration.RecordChangeAsync(actor, "flow.save", id, revision);
            return new RevisionResult(id, revision);
        }, EditFlows);

    public Task<PublishResult> PublishAsync(Account actor, Guid id, int revision, bool activate) =>
        access.WriteAsync(actor, async () =>
        {
            var graph = await flows.ReadPendingGraphAsync(actor.FirmId, id, revision)
                ?? throw ConfigurationAccess.RevisionConflict();
            CheckFormSource(graph);
            if (graph.Business == FlowGraph.CustomBusiness)
            {
                var form = graph.FormId is Guid formId && graph.FormVersion is int formVersion
                    ? await forms.FormVersionAsync(actor.FirmId, formId, formVersion) : null;
                if (form == null) throw new ApplicationFault(FaultKind.InvalidInput,"请绑定一个已发布的申请表单版本。");
                await forms.CacheBoundEditionAsync(actor.FirmId,graph.FormId!.Value,form);
                foreach (var node in graph.Nodes.Where(n => n.Kind == "condition"))
                    if (!form.Fields.Any(f => f.Required && f.Kind == (node.Field == "amount" ? "amount" : "category")))
                        throw new ApplicationFault(FaultKind.InvalidInput,$"请在绑定的表单中设置「{node.Label}」所需的必填流程金额或流程类别字段。");
            }
            await LoadEligibleCandidatesAsync(actor, graph);
            var version = await flows.PublishAsync(actor, id, revision);
            if (version < 1) throw ConfigurationAccess.RevisionConflict();

            if (activate || graph.Business == FlowGraph.CustomBusiness) await flows.ActivateAsync(actor.FirmId, id, version);
            await configuration.RecordChangeAsync(actor, "flow.publish", id, revision + 1);
            return new PublishResult(version, revision + 1);
        }, PublishFlows);

    private static void CheckFormSource(FlowGraph graph)
    {
        if (graph.Business != FlowGraph.CustomBusiness && graph.FormId != null)
            throw new ApplicationFault(FaultKind.InvalidInput, "此流程使用系统内置表单，请重新保存草稿。");
    }

    public Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision) =>
        access.WriteAsync(actor, async () =>
        {
            var flow = await flows.ReadDraftAsync(actor.FirmId,id) ?? throw ConfigurationAccess.RevisionConflict();
            if (flow.Published > 0 || (flow.Graph.TryGetProperty("originId",out var origin) && !string.IsNullOrEmpty(origin.GetString())))
                await access.RequireAnyAsync(actor, PublishFlows);
            if (!await flows.DeleteAsync(actor,id,revision)) throw ConfigurationAccess.RevisionConflict();
            await configuration.RecordChangeAsync(actor,"flow.delete",id,revision+1);
            return new RevisionResult(id,revision+1);
        }, EditFlows);

    public Task<PreviewResult> PreviewAsync(Account actor, PreviewFlow request) =>
        access.WriteAsync(actor, async () =>
        {
            if (request.Graph is null || request.Amount < 0 || request.CaseType?.Length > 100 || request.RejectedNodes?.Length > 100)
                throw new ApplicationFault(FaultKind.InvalidInput, "请提供流程图和有效的试跑参数。");

            var candidates = await LoadEligibleCandidatesAsync(actor, request.Graph);
            return PreviewPath(actor.Id, request.Graph, request.Amount, request,
                (request.RejectedNodes ?? []).ToHashSet(), candidates);
        }, EditFlows, PublishFlows);

    private async Task<List<FlowCandidate>> LoadEligibleCandidatesAsync(Account actor, FlowGraph graph)
    {
        graph.CheckDraft();
        var roles = graph.Nodes.Where(node => node.Kind == "approval").SelectMany(node => node.FallbackRoleId is Guid backup ? node.CandidateRoles().Append(backup) : node.CandidateRoles()).Distinct();
        var enabled = (await flows.ListRolesAsync(actor.FirmId)).Where(r => r.Enabled).Select(r => r.Id).ToHashSet();
        if (roles.Any(id => !enabled.Contains(id))) throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所已启用的审批角色。");
        var candidates = await flows.ListCandidatesAsync(actor, roles);
        graph.CheckPublication(candidates.Select(candidate => candidate.RoleId).ToHashSet());
        return candidates;
    }

    private static PreviewResult PreviewPath(Guid applicant, FlowGraph graph, decimal amount, PreviewFlow input,
        HashSet<string> rejected, IReadOnlyList<FlowCandidate> candidates)
    {
        var nodes = graph.Nodes.ToDictionary(node => node.Id);
        var exits = graph.Edges.ToLookup(edge => edge.Source);
        var steps = new List<PreviewStep>();
        var current = graph.Nodes.Single(node => node.Kind == "start");
        while (true)
        {
            int? count = null;
            string? mode = null;
            var branch = current.Kind == "condition" ? (graph.Matches(current, amount, (current.Field switch { "letterDeposit" => input.LetterDeposit, "letterStage" => input.LetterStage, _ => input.CaseType }) ?? "") ? "yes" : "no") : null;
            if (current.Kind == "approval")
            {
                var roles = current.CandidateRoles().ToHashSet();
                var eligible = candidates.Where(candidate =>
                    (current.CandidateScope != "team" || candidate.SameTeam) &&
                    (!current.ExcludeApplicant || candidate.UserId != applicant)).ToList();
                count = eligible.Where(c => roles.Contains(c.RoleId)).Select(c => c.UserId).Distinct().Count();
                if (count == 0 && current.FallbackRoleId is Guid backup)
                    count = eligible.Where(c => c.RoleId == backup).Select(c => c.UserId).Distinct().Count();
                mode = current.ApprovalMode ?? "any";
                if (current.RouteRejection) branch = rejected.Contains(current.Id) ? "rejected" : "approved";
            }

            steps.Add(new PreviewStep(current.Id, current.Label, current.Kind, count == 0 ? null : branch, count, mode));
            if (count == 0 || current.Kind == "end") return new PreviewResult(steps, count == 0);
            current = nodes[exits[current.Id].Single(edge => (edge.Branch ?? "") == (branch ?? "")).Target];
        }
    }
}
