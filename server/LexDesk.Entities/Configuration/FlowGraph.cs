using System.Globalization;
using LexDesk.Common;

namespace LexDesk.Entities.Configuration;

public sealed record FlowNode(string Id, string Kind, string Label, double X, double Y,
    Guid? RoleId, string? Field, string? Value, Guid[]? RoleIds = null, string? CandidateScope = null,
    string? ApprovalMode = null, bool ExcludeApplicant = false, bool RouteRejection = false, string? Operator = null, Guid? FallbackRoleId = null)
{
    public Guid[] CandidateRoles() => RoleIds ?? (RoleId is Guid role ? [role] : []);

    public string Comparison => Operator ?? (Field == "amount" ? "gte" : "eq");
}
public sealed record FlowEdge(string Source, string Target, string? Branch);
public sealed record FlowGraph(FlowNode[] Nodes, FlowEdge[] Edges, string? Business = null, string? OriginId = null, string? Teams = null, bool AllowReturn = true, bool AllowWithdraw = true, Guid? FormId = null, int? FormVersion = null)
{
    public const string CustomBusiness = "自定义申请";
    public static IReadOnlyList<string> BuiltInBusinesses { get; } =
        ["受案", "开函", "用章", "合同审查意见书", "开票", "退押", "归档", "报销", "借阅", "日常申请", "项目审批", "解除合同"];

    public void CheckDraft()
    {
        if ((Business is not (null or CustomBusiness) && !BuiltInBusinesses.Contains(Business)) || ((FormId == null) != (FormVersion == null)) ||
            OriginId?.Length > 120 || Teams?.Length > 4000 || (!string.IsNullOrEmpty(Teams) && Teams.Split('、').Any(t => !Guid.TryParse(t,out _))))
            throw new ApplicationFault(FaultKind.InvalidInput, "业务类型或适用团队无效。");
        if (Nodes is null || Edges is null || Nodes.Length > 100 || Edges.Length > 200)
            throw new ApplicationFault(FaultKind.InvalidInput, "流程最多支持 100 个节点、200 条连线。");
        if (Nodes.Any(n => n is null || string.IsNullOrWhiteSpace(n.Id) || n.Id.Length > 80 ||
            n.Kind is not ("start" or "approval" or "condition" or "end") || n.Label is null || n.Label.Length > 80 ||
            n.Field?.Length > 40 || n.Value?.Length > 100 || !double.IsFinite(n.X) || !double.IsFinite(n.Y) ||
            Math.Abs(n.X) > 100000 || Math.Abs(n.Y) > 100000 || n.RoleIds?.Length > 20 ||
            n.CandidateScope is not (null or "firm" or "team") || n.ApprovalMode is not (null or "any" or "all") ||
            n.Operator is not (null or "gte" or "gt" or "lte" or "lt" or "eq" or "ne")))
            throw new ApplicationFault(FaultKind.InvalidInput, "节点编号、类型、坐标或名称无效。");
        var ids = Nodes.Select(n => n.Id).ToHashSet();
        if (ids.Count != Nodes.Length || Edges.Any(e => e is null || !ids.Contains(e.Source) || !ids.Contains(e.Target) ||
            e.Branch is not (null or "" or "yes" or "no" or "approved" or "rejected")))
            throw new ApplicationFault(FaultKind.InvalidInput, "连线引用或节点编号无效。");
    }

    public void CheckPublication(HashSet<Guid> staffedRoles)
    {
        CheckDraft();
        if (Nodes.Count(n => n.Kind == "start") != 1 || !Nodes.Any(n => n.Kind == "end") ||
            !Nodes.Any(n => n.Kind == "approval")) throw new ApplicationFault(FaultKind.InvalidInput, "须有一个开始、至少一个结束及至少一个审批节点。");
        var outgoing = Edges.ToLookup(e => e.Source);
        foreach (var n in Nodes)
        {
            var exits = outgoing[n.Id].ToArray();
            if (string.IsNullOrWhiteSpace(n.Label)) throw new ApplicationFault(FaultKind.InvalidInput, "请为每个节点填写名称。");
            if (n.Kind == "approval")
            {
                var roles = n.CandidateRoles();
                if (roles.Length == 0 || (roles.Any(role => !staffedRoles.Contains(role)) && !(n.FallbackRoleId is Guid backup && staffedRoles.Contains(backup))))
                    throw new ApplicationFault(FaultKind.InvalidInput, $"「{n.Label}」须选择本所有在岗成员的启用角色。");
                if (n.RouteRejection)
                {
                    CheckBranches(n, exits, "approved", "rejected", "通过", "驳回");
                    continue;
                }
            }
            if (n.Kind == "condition")
            {
                if (n.Field == "amount")
                {
                    if (!decimal.TryParse(n.Value, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var amount) || amount < 0)
                        throw new ApplicationFault(FaultKind.InvalidInput, $"「{n.Label}」须填写有效的非负金额。");
                }
                else if ((n.Field != "caseType" && !(Business == "开函" && (n.Field == "letterStage" && n.Value is ("首函" or "续函" or "特殊开函") || n.Field == "letterDeposit" && n.Value is ("待核押" or "已交" or "免交")))) || string.IsNullOrWhiteSpace(n.Value) || n.Comparison is not ("eq" or "ne"))
                    throw new ApplicationFault(FaultKind.InvalidInput, $"「{n.Label}」须配置判断字段及比较值。");
                CheckBranches(n, exits, "yes", "no", "是", "否");
            }
            else if (exits.Length != (n.Kind == "end" ? 0 : 1) || exits.Any(e => !string.IsNullOrEmpty(e.Branch)))
                throw new ApplicationFault(FaultKind.InvalidInput, $"请检查「{n.Label}」的出口连线。");
        }
        var visited = new HashSet<string>();
        var active = new HashSet<string>();
        void Visit(string id)
        {
            if (active.Contains(id)) throw new ApplicationFault(FaultKind.InvalidInput, "流程含循环连线。");
            if (!visited.Add(id)) return;
            active.Add(id);
            foreach (var edge in outgoing[id]) Visit(edge.Target);
            active.Remove(id);
        }
        Visit(Nodes.Single(n => n.Kind == "start").Id);
        if (visited.Count != Nodes.Length) throw new ApplicationFault(FaultKind.InvalidInput, "有节点无法从开始节点到达。");
        if (Business == "解除合同")
        {
            var steps = Nodes.Where(n => n.Kind == "approval").ToArray();
            if (steps.Length < 2 || Nodes.Any(n => n.Kind == "condition" || n.RouteRejection) || steps.Any(n => n.ApprovalMode == "all"))
                throw new ApplicationFault(FaultKind.InvalidInput, "解除合同须依次经过财务核对和终审，请设置至少两个串行或签节点。");
        }
        if (Business == "归档")
        {
            var byId = Nodes.ToDictionary(n => n.Id);
            var uncheckedNodes = new Stack<FlowNode>();
            uncheckedNodes.Push(Nodes.Single(n => n.Kind == "start"));
            visited.Clear();
            while (uncheckedNodes.TryPop(out var current))
            {
                if (!visited.Add(current.Id) || current.Kind == "approval") continue;
                if (current.Kind == "end") throw new ApplicationFault(FaultKind.InvalidInput, "归档的每条路径都须经过人工节点核验材料。");
                foreach (var edge in outgoing[current.Id]) uncheckedNodes.Push(byId[edge.Target]);
            }
        }
    }

    private static void CheckBranches(FlowNode node, FlowEdge[] exits, string first, string second, string firstLabel, string secondLabel)
    {
        if (exits.Length != 2 || exits.Count(e => e.Branch == first) != 1 || exits.Count(e => e.Branch == second) != 1)
            throw new ApplicationFault(FaultKind.InvalidInput,  $"「{node.Label}」需要各一条“{firstLabel}”和“{secondLabel}”分支。");
    }

    public bool Matches(FlowNode node, decimal amount, string caseType, bool exactCaseType = false)
    {
        var comparison = node.Field == "amount"
            ? amount.CompareTo(decimal.Parse(node.Value!, CultureInfo.InvariantCulture))
            : exactCaseType ? string.CompareOrdinal(caseType, node.Value) : string.Compare(caseType.Trim(), node.Value!.Trim(), StringComparison.OrdinalIgnoreCase);
        return node.Comparison switch
        {
            "gte" => comparison >= 0,
            "gt" => comparison > 0,
            "lte" => comparison <= 0,
            "lt" => comparison < 0,
            "ne" => comparison != 0,
            _ => comparison == 0
        };
    }
}
