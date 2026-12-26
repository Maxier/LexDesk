using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
using LexDesk.Services.Business;
using static LexDesk.Contracts.Configuration.ConfigurationPermissions;

namespace LexDesk.Services.Configuration;

internal sealed class PersonnelService(IPersonnelRepository people, IRoleRepository roles,
    IConfigurationRepository configuration, IAccountPasswords passwords, ConfigurationAccess access) : IPersonnelService
{
    public async Task<PersonnelCatalog> ListAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        var entries = await people.ListAsync(actor.FirmId);
        var departments = await roles.ListTeamsAsync(actor.FirmId);
        var options = await people.ListRolesAsync(actor.FirmId);
        if (options.Count == 0)
            options = WorkspaceService.DefaultRows.Value.EnumerateArray()
                .Where(row => row.GetProperty("kind").GetString() == "roles")
                .Select(row => new PersonnelRole { Id = row.GetProperty("id").GetString()!,
                    Name = row.GetProperty("title").GetString()!, Enabled = true }).ToList();
        var accountRoles = (await roles.ListAsync(actor.FirmId)).Select(role => new AccountRoleOption(
            role.Id, role.Name, role.Enabled, role.Permissions.Where(p => p == ManageRoles || p.StartsWith("oa."))
                .Select(p => p == ManageRoles ? "system" : p[3..]).Distinct().ToArray())).ToList();
        return new PersonnelCatalog(entries, departments, options, accountRoles);
    }

    public async Task<PersonnelEntry?> FindAsync(Account actor, Guid id)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        return await people.FindAsync(actor.FirmId, id);
    }

    private static Dictionary<string,string>? Snapshot(PersonnelEntry? person) => person is null ? null : new()
    {
        ["姓名"] = person.DisplayName, ["账号"] = person.Username, ["状态"] = person.Enabled ? "启用" : "停用",
        ["部门与团队"] = string.Join("、",person.DepartmentIds), ["办公电话"] = person.Phone ?? "",
        ["直接分配的业务角色"] = string.Join("、",person.RoleIds ?? []),
        ["取消的默认业务角色"] = string.Join("、",person.ExcludedRoleIds ?? []),
        ["审批与配置角色"] = string.Join("、",person.AccountRoleIds ?? [])
    };

    public Task<RevisionResult> SaveAsync(Account actor, Guid id, EditPersonnel request) =>
        access.WriteAsync(actor, async () =>
        {
            var username = request.Username?.Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(username) || username.Length > 128)
                throw new ApplicationFault(FaultKind.InvalidInput, "登录账号须为 1 至 128 个字符。");
            if (string.IsNullOrWhiteSpace(request.DisplayName) || request.DisplayName.Trim().Length > 80)
                throw new ApplicationFault(FaultKind.InvalidInput, "姓名须为 1 至 80 个字符。");
            if (request.Revision < 0 || request.DepartmentIds?.Length > 1000 || request.RoleIds?.Length > 1000 ||
                request.ExcludedRoleIds?.Length > 1000 || request.AccountRoleIds?.Length > 1000)
                throw new ApplicationFault(FaultKind.InvalidInput, "人员版本或所属部门无效。");

            var resetPassword = !string.IsNullOrEmpty(request.Password);
            if ((request.Revision == 0 || resetPassword) &&
                (string.IsNullOrWhiteSpace(request.Password) || request.Password.Length is < 8 or > 1024))
                throw new ApplicationFault(FaultKind.InvalidInput, "登录密码须为 8 至 1024 个字符。");

            var firm = actor.FirmId;
            var previous = request.Revision == 0 ? null : await people.FindAsync(firm,id);
            var previousRoles = previous?.RoleIds ?? [];
            var requestedRoles = request.RoleIds?.Distinct().ToArray() ?? previousRoles;
            var added = requestedRoles.Except(previousRoles).ToArray();
            var removed = previousRoles.Except(requestedRoles).ToArray();
            var previousExcluded = previous?.ExcludedRoleIds ?? [];
            var excluded = (request.ExcludedRoleIds ?? previousExcluded).Except(requestedRoles).ToArray();
            var newlyExcluded = excluded.Except(previousExcluded).ToArray();
            var changed = added.Union(removed).Union(newlyExcluded).Union(previousExcluded.Except(excluded)).ToArray();
            if (request.RoleIds is not null && request.OriginalRoleIds is not null &&
                !previousRoles.ToHashSet().SetEquals(request.OriginalRoleIds))
                throw ConfigurationAccess.RevisionConflict();
            if (request.OriginalExcludedRoleIds is not null && !previousExcluded.ToHashSet().SetEquals(request.OriginalExcludedRoleIds))
                throw ConfigurationAccess.RevisionConflict();
            var departments = (request.DepartmentIds ?? []).Distinct().ToArray();
            if (departments.Length > 0 && await roles.CountTeamsAsync(firm, departments) != departments.Length)
                throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所部门。");
            if (await people.UsernameExistsAsync(id, username))
                throw new ApplicationFault(FaultKind.Conflict, "该登录账号不可用，请使用其他账号。");

            if (request.Phone?.Length > 48) throw new ApplicationFault(FaultKind.InvalidInput, "办公电话最多 48 个字符");
            var previousAccounts = previous?.AccountRoleIds ?? [];
            var accountRoles = request.AccountRoleIds?.Distinct().ToArray() ?? previousAccounts;
            if (request.AccountRoleIds is not null && request.OriginalAccountRoleIds is not null &&
                !previousAccounts.ToHashSet().SetEquals(request.OriginalAccountRoleIds))
                throw ConfigurationAccess.RevisionConflict();
            var person = new PersonnelEntry(id, username, request.DisplayName.Trim(), request.Enabled, request.Revision, departments,
                request.Phone?.Trim(), requestedRoles, accountRoles, excluded);
            var passwordHash = resetPassword ? passwords.Hash(new Account { Id = id, FirmId = firm, Username = username }, request.Password!) : null;
            if (changed.Length != 0)
            {
                var options = await people.ListRolesAsync(firm);
                if (options.Count == 0)
                {
                    await people.InitializeDefaultsAsync(firm, WorkspaceService.DefaultRows.Value.GetRawText());
                    options = await people.ListRolesAsync(firm);
                }
                if (added.Union(newlyExcluded).Except(options.Where(role => role.Enabled).Select(role => role.Id)).Any())
                    throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所已启用的业务角色。");
            }
            var mayLoseManager = previous?.Enabled == true && (!person.Enabled || removed.Length != 0 ||
                newlyExcluded.Length != 0 || previousAccounts.Except(accountRoles).Any());
            var hadManager = mayLoseManager && await people.HasBusinessRoleManagerAsync(firm);
            if (!await people.SaveAsync(firm, person, passwordHash)) throw ConfigurationAccess.RevisionConflict();
            if (!previousAccounts.ToHashSet().SetEquals(accountRoles))
                await UpdateAccountRolesAsync(firm,id,previousAccounts,accountRoles);
            if (changed.Length != 0)
                await people.UpdateRolesAsync(firm, id, changed, requestedRoles, excluded);
            await access.RequireActiveRoleManagerAsync(firm);
            if (hadManager && !await people.HasBusinessRoleManagerAsync(firm))
                throw new ApplicationFault(FaultKind.Conflict, "请保留至少一名可管理授权的启用人员。");
            await configuration.RecordChangeAsync(actor, "personnel.save", id, request.Revision + 1,
                Snapshot(previous),Snapshot(person with { Phone = person.Phone ?? previous?.Phone }));
            return new RevisionResult(id, request.Revision + 1);
        }, ManageRoles);

    private async Task UpdateAccountRolesAsync(Guid firm, Guid personId, Guid[] previous, Guid[] requested)
    {
        var catalog = await roles.ListAsync(firm);
        var added = requested.Except(previous).ToHashSet();
        var removed = previous.Except(requested).ToHashSet();
        if (added.Except(catalog.Where(role => role.Enabled).Select(role => role.Id)).Any())
            throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所已启用的审批与配置角色。");
        foreach (var role in catalog.Where(role => added.Contains(role.Id) || removed.Contains(role.Id)))
        {
            var members = role.MemberIds.Where(id => id != personId).ToList();
            if (added.Contains(role.Id)) members.Add(personId);
            if (members.Count > 1000) throw new ApplicationFault(FaultKind.InvalidInput,"角色成员不能超过 1000 人。");
            if (!await roles.SaveAsync(firm,role with { MemberIds = members.ToArray() }))
                throw ConfigurationAccess.RevisionConflict();
        }
    }

    public Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision) =>
        access.WriteAsync(actor, async () =>
        {
            var person = await people.FindAsync(actor.FirmId, id)
                ?? throw new ApplicationFault(FaultKind.NotFound, "人员已删除或不存在。");
            if (person.Revision != revision || !await people.DeleteAsync(actor.FirmId, id, revision))
                throw ConfigurationAccess.RevisionConflict();
            await access.RequireActiveRoleManagerAsync(actor.FirmId);
            await configuration.RecordChangeAsync(actor, "personnel.delete", id, revision + 1,Snapshot(person));
            return new RevisionResult(id, revision + 1);
        }, ManageRoles);
}
