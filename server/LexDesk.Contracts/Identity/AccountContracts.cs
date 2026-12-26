using LexDesk.Entities.Identity;

namespace LexDesk.Contracts.Identity;

public sealed record LoginRequest(string? Username, string? Password, PuzzleAnswer? Puzzle = null, Guid? PuzzleTicket = null,
    bool? RememberPassword = null, bool UseRememberedPassword = false);
public sealed record PuzzleAnswer(Guid ChallengeId, int X);
public sealed record PuzzleRequest(string? Username);
public sealed record VerifyPuzzleRequest(string? Username, Guid ChallengeId, int X);
public sealed record PuzzleChallenge(Guid ChallengeId, int Width, int Height, int PieceSize, int Y,
    string Background, string Piece);

public sealed record AccountProfile(Guid Id, string DisplayName, Guid FirmId, IReadOnlyList<string> Teams,
    IReadOnlyList<string> Permissions, string Phone, string? Appearance, int Revision);

public sealed record PersonalDetails(string? DisplayName, string? Phone, int Revision);
public sealed record PasswordChange(string? CurrentPassword, string? NewPassword);
public sealed record AppearanceRequest(string? Mode, Guid AccountId, bool Initial = false);

public enum PasswordCheck { Failed, Valid, NeedsRehash }
