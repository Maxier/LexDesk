using LexDesk.Entities.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Contracts.Configuration;

public sealed record EditRole(string? Name, bool Enabled, string[]? Permissions, Guid[]? MemberIds, int Revision,
    string DirectoryScope = "self", string? Description = null, Guid[]? DirectoryTeamIds = null);

public sealed record RoleCatalog(IReadOnlyList<FirmRole> Roles, IReadOnlyList<NamedOption> Teams,
    IReadOnlyList<MemberOption> Members, IReadOnlyDictionary<string, string> Operations);
