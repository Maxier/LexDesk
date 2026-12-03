namespace LexDesk.Entities.Configuration;

public sealed record FirmRole(Guid Id, string Name, bool Enabled, int Revision, string Description,
    string DirectoryScope, Guid[] DirectoryTeamIds, string[] Permissions, Guid[] MemberIds);
