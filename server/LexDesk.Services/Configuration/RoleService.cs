using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;
using static LexDesk.Contracts.Configuration.ConfigurationPermissions;

namespace LexDesk.Services.Configuration;

internal sealed class RoleService(IRoleRepository roles, IConfigurationRepository configuration,
    IFlowRepository flows, ConfigurationAccess access) : IRoleService
{
    public async Task<RoleCatalog> ListAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        var items = await roles.ListAsync(actor.FirmId);
        var members = await roles.ListMembersAsync(actor.FirmId);
        var teams = await roles.ListTeamsAsync(actor.FirmId);
        return new RoleCatalog(items, teams, members, Operations);
    }

    public async Task<FirmRole?> FindAsync(Account actor, Guid id)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        return await roles.FindAsync(actor.FirmId, id);
    }

    public Task<RevisionResult> SaveAsync(Account actor, Guid id, EditRole request) =>
        access.WriteAsync(actor, () => SaveRoleAsync(actor, id, request), ManageRoles);

    public Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision) =>
        access.WriteAsync(actor, async () =>
        {
            var role = await roles.FindAsync(actor.FirmId, id)
                ?? throw new ApplicationFault(FaultKind.NotFound, "角色已删除或不存在。");
            if (role.Revision != revision) throw ConfigurationAccess.RevisionConflict();
            if (await flows.ReferencesRoleAsync(actor.FirmId, id))
                throw new ApplicationFault(FaultKind.Conflict, "角色仍被流程草稿或当前发布版本引用。请先替换审批角色并保存，必要时发布新版本。");
            if (!await roles.DeleteAsync(actor.FirmId, id, revision)) throw ConfigurationAccess.RevisionConflict();
            await access.RequireActiveRoleManagerAsync(actor.FirmId);
            await configuration.RecordChangeAsync(actor, "role.delete", id, revision + 1);
            return new RevisionResult(id, revision + 1);
        }, ManageRoles);

    private async Task<RevisionResult> SaveRoleAsync(Account actor, Guid id, EditRole request)
    {
        var name = ConfigurationAccess.ValidateName(request.Name);
        var description = request.Description?.Trim() ?? "";
        var teamIds = request.DirectoryScope == "custom" ? request.DirectoryTeamIds?.Distinct().ToArray() : [];
        if (request.Permissions is null || request.Permissions.Any(p => p is null || !Operations.ContainsKey(p)) ||
            request.MemberIds is null || request.MemberIds.Length > 1000 || request.Revision < 0 ||
            request.DirectoryScope is not ("self" or "team" or "custom" or "firm") || description.Length > 300 ||
            teamIds is null || teamIds.Length > 1000 || (request.DirectoryScope == "custom" && teamIds.Length == 0))
            throw new ApplicationFault(FaultKind.InvalidInput, "角色权限或成员无效。");

        var firm = actor.FirmId;
        var memberIds = request.MemberIds.Distinct().ToArray();
        if (await roles.NameExistsAsync(firm, id, name))
            throw new ApplicationFault(FaultKind.Conflict, "本所已有同名角色。");
        if (await roles.CountMembersAsync(firm, memberIds) != memberIds.Length)
            throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所有效成员。");
        if (teamIds.Length > 0 && await roles.CountTeamsAsync(firm, teamIds) != teamIds.Length)
            throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所团队。");

        var role = new FirmRole(id, name, request.Enabled, request.Revision, description, request.DirectoryScope,
            teamIds, request.Permissions.Distinct().ToArray(), memberIds);
        if (!await roles.SaveAsync(firm, role)) throw ConfigurationAccess.RevisionConflict();
        await access.RequireActiveRoleManagerAsync(firm);

        var revision = request.Revision + 1;
        await configuration.RecordChangeAsync(actor, "role.save", id, revision);
        return new RevisionResult(id, revision);
    }
}
