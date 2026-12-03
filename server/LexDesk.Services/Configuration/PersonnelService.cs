using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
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
        return new PersonnelCatalog(entries, departments);
    }

    public async Task<PersonnelEntry?> FindAsync(Account actor, Guid id)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        return await people.FindAsync(actor.FirmId, id);
    }

    private static Dictionary<string,string>? Snapshot(PersonnelEntry? person) => person is null ? null : new()
    {
        ["姓名"] = person.DisplayName, ["账号"] = person.Username, ["状态"] = person.Enabled ? "启用" : "停用",
        ["部门与团队"] = string.Join("、",person.DepartmentIds), ["办公电话"] = person.Phone ?? ""
    };

    public Task<RevisionResult> SaveAsync(Account actor, Guid id, EditPersonnel request) =>
        access.WriteAsync(actor, async () =>
        {
            var username = request.Username?.Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(username) || username.Length > 128)
                throw new ApplicationFault(FaultKind.InvalidInput, "登录账号须为 1 至 128 个字符。");
            if (string.IsNullOrWhiteSpace(request.DisplayName) || request.DisplayName.Trim().Length > 80)
                throw new ApplicationFault(FaultKind.InvalidInput, "姓名须为 1 至 80 个字符。");
            if (request.Revision < 0 || request.DepartmentIds?.Length > 1000)
                throw new ApplicationFault(FaultKind.InvalidInput, "人员版本或所属部门无效。");

            var resetPassword = !string.IsNullOrEmpty(request.Password);
            if ((request.Revision == 0 || resetPassword) &&
                (string.IsNullOrWhiteSpace(request.Password) || request.Password.Length is < 8 or > 1024))
                throw new ApplicationFault(FaultKind.InvalidInput, "登录密码须为 8 至 1024 个字符。");

            var firm = actor.FirmId;
            var previous = request.Revision == 0 ? null : await people.FindAsync(firm,id);
            var departments = (request.DepartmentIds ?? []).Distinct().ToArray();
            if (departments.Length > 0 && await roles.CountTeamsAsync(firm, departments) != departments.Length)
                throw new ApplicationFault(FaultKind.InvalidInput, "请选择本所部门。");
            if (await people.UsernameExistsAsync(id, username))
                throw new ApplicationFault(FaultKind.Conflict, "该登录账号不可用，请使用其他账号。");

            if (request.Phone?.Length > 48) throw new ApplicationFault(FaultKind.InvalidInput, "办公电话最多 48 个字符");
            var person = new PersonnelEntry(id, username, request.DisplayName.Trim(), request.Enabled, request.Revision, departments, request.Phone?.Trim());
            var passwordHash = resetPassword ? passwords.Hash(new Account { Id = id, FirmId = firm, Username = username }, request.Password!) : null;
            if (!await people.SaveAsync(firm, person, passwordHash)) throw ConfigurationAccess.RevisionConflict();
            await access.RequireActiveRoleManagerAsync(firm);
            await configuration.RecordChangeAsync(actor, "personnel.save", id, request.Revision + 1,
                Snapshot(previous),Snapshot(person with { Phone = person.Phone ?? previous?.Phone }));
            return new RevisionResult(id, request.Revision + 1);
        }, ManageRoles);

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
