using LexDesk.Entities.Identity;
using System.Text.Json.Serialization;

namespace LexDesk.Contracts.Configuration;

public sealed record PersonnelEntry(Guid Id, string Username, string DisplayName, bool Enabled, int Revision, Guid[] DepartmentIds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Phone = null);
public sealed record PersonnelCatalog(IReadOnlyList<PersonnelEntry> People, IReadOnlyList<NamedOption> Departments);
public sealed record EditPersonnel(string? Username, string? DisplayName, bool Enabled, int Revision, Guid[]? DepartmentIds,
    string? Password = null, string? Phone = null);
