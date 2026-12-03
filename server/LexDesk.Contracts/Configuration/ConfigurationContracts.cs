using System.Collections.ObjectModel;
using LexDesk.Entities.Identity;

namespace LexDesk.Contracts.Configuration;

public static class ConfigurationPermissions
{
    public const string ManageRoles = "roles.manage";
    public const string EditFlows = "flows.edit";
    public const string PublishFlows = "flows.publish";
    public const string ReadDirectory = "directory.read";

    public static IReadOnlyDictionary<string, string> Operations { get; } =
        new ReadOnlyDictionary<string, string>(new Dictionary<string, string>
        {
            [ManageRoles] = "管理人员、角色与授权",
            [EditFlows] = "设计流程并保存草稿",
            [PublishFlows] = "发布流程版本",
            [ReadDirectory] = "查看成员目录",
            ["oa.director"] = "业务岗位 · 主任",
            ["oa.lawyer"] = "业务岗位 · 承办律师",
            ["oa.reviewer"] = "业务岗位 · 受案审查员",
            ["oa.lead"] = "业务岗位 · 团队负责人",
            ["oa.finance"] = "业务岗位 · 财务经办",
            ["oa.admin"] = "业务岗位 · 行政经办",
            ["oa.archivist"] = "业务岗位 · 档案员",
            ["oa.system"] = "业务岗位 · 系统管理员",
            ["oa.assistant"] = "业务岗位 · 律师助理",
            ["oa.auditrole"] = "业务岗位 · 审计员"
        });
}

public sealed class MemberOption
{
    public Guid Id { get; set; }
    public string Username { get; set; } = "";
    public string Label { get; set; } = "";
    public bool Enabled { get; set; } = true;
}

public sealed class NamedOption
{
    public string? BusinessKey { get; set; }
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public bool Enabled { get; set; } = true;
}

public sealed record RevisionResult(Guid Id, int Revision);
