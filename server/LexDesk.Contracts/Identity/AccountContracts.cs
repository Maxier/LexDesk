using LexDesk.Entities.Identity;

namespace LexDesk.Contracts.Identity;

public sealed record LoginRequest(string? Username, string? Password);

public sealed record AccountProfile(Guid Id, string DisplayName, Guid FirmId, IReadOnlyList<string> Teams,
    IReadOnlyList<string> Permissions);

public enum PasswordCheck { Failed, Valid, NeedsRehash }
