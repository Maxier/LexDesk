using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Configuration;

internal sealed class ConfigurationAccess(IConfigurationRepository configuration, IRoleRepository roles)
{
    public async Task RequireActiveRoleManagerAsync(Guid firmId)
    {
        if (!await roles.HasActiveRoleManagerAsync(firmId))
            throw new ApplicationFault(FaultKind.Conflict, "请先给另一位有效成员授权，所内须保留一位能管理角色的成员。");
    }

    public async Task RequireAnyAsync(Account actor, params string[] permissions)
    {
        var actual = await configuration.ListPermissionsAsync(actor);
        if (!permissions.Any(actual.Contains))
            throw new ApplicationFault(FaultKind.Forbidden, "当前账号无此权限。");
    }

    public Task<T> WriteAsync<T>(Account actor, Func<Task<T>> operation, params string[] permissions) =>
        configuration.InFirmWriteTransactionAsync(actor.FirmId, async () =>
        {
            // A queued write must check the latest grants after it acquires the firm lock.
            await RequireAnyAsync(actor, permissions);
            return await operation();
        });

    public static string ValidateName(string? value) => value?.Trim() is { Length: > 0 and <= 80 } name
        ? name : throw new ApplicationFault(FaultKind.InvalidInput, "名称须为 1 至 80 个字符。");

    public static ApplicationFault RevisionConflict() =>
        new(FaultKind.Conflict, "配置已变更，请重新加载后再操作。");
}
