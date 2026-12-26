using LexDesk.Entities.Identity;
using System.Text.Json.Serialization;

namespace LexDesk.Contracts.Configuration;

public sealed record PersonnelEntry(Guid Id, string Username, string DisplayName, bool Enabled, int Revision, Guid[] DepartmentIds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Phone = null,
    string[]? RoleIds = null, Guid[]? AccountRoleIds = null, string[]? ExcludedRoleIds = null);
public sealed class PersonnelRole
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public bool Enabled { get; set; }
}
public sealed record AccountRoleOption(Guid Id, string Name, bool Enabled, string[] BusinessRoles);
public sealed record PersonnelCatalog(IReadOnlyList<PersonnelEntry> People, IReadOnlyList<NamedOption> Departments,
    IReadOnlyList<PersonnelRole> Roles, IReadOnlyList<AccountRoleOption> AccountRoles);
public sealed record EditPersonnel(string? Username, string? DisplayName, bool Enabled, int Revision, Guid[]? DepartmentIds,
    string? Password = null, string? Phone = null, string[]? RoleIds = null, string[]? OriginalRoleIds = null,
    Guid[]? AccountRoleIds = null, Guid[]? OriginalAccountRoleIds = null,
    string[]? ExcludedRoleIds = null, string[]? OriginalExcludedRoleIds = null);
