using System.Security.Cryptography;
using LexDesk.Contracts.Identity;
using Microsoft.Extensions.Caching.Memory;

namespace LexDesk.Api.Identity;

public sealed class LoginPuzzles : IDisposable
{
    private const int Threshold = 3;
    private static readonly TimeSpan AttemptWindow = TimeSpan.FromMinutes(5);
    private readonly MemoryCache attempts = new(new MemoryCacheOptions { SizeLimit = 8192 });
    private readonly MemoryCache challenges = new(new MemoryCacheOptions { SizeLimit = 4096 });
    private readonly MemoryCache tickets = new(new MemoryCacheOptions { SizeLimit = 4096 });
    private readonly object gate = new();
    private sealed record Solution(string Account, int X);

    public PuzzleChallenge Create(string username)
    {
        var id = Guid.NewGuid();
        var x = RandomNumberGenerator.GetInt32(PuzzleImage.Size + 12, PuzzleImage.Width - PuzzleImage.Size - 4);
        var y = RandomNumberGenerator.GetInt32(5, PuzzleImage.Height - PuzzleImage.Size - 4);
        var image = PuzzleImage.Render(x, y);
        challenges.Set(id, new Solution(AccountKey(username), x), Entry(TimeSpan.FromMinutes(2)));
        return new(id, PuzzleImage.Width, PuzzleImage.Height, PuzzleImage.Size, y, image.Background, image.Piece);
    }

    // Both the immediate verification route and the original login route consume the same challenge.
    private bool ConsumeAnswer(string key, PuzzleAnswer answer)
    {
        var solution = challenges.Get<Solution>(answer.ChallengeId);
        challenges.Remove(answer.ChallengeId);
        return solution is not null && solution.Account == key && Math.Abs((long)answer.X - solution.X) <= 4;
    }

    public Guid? Verify(string username, PuzzleAnswer answer)
    {
        var key = AccountKey(username);
        lock (gate)
        {
            if (!ConsumeAnswer(key, answer)) return null;
            var ticket = Guid.NewGuid();
            tickets.Set(ticket, key, Entry(TimeSpan.FromMinutes(2)));
            return ticket;
        }
    }

    public (bool Allowed, bool RequireNext) BeginAttempt(string username, PuzzleAnswer? answer, Guid? ticket = null)
    {
        var key = AccountKey(username);
        lock (gate)
        {
            var now = DateTimeOffset.UtcNow;
            var recent = attempts.Get<Queue<DateTimeOffset>>(key) ?? new(Threshold);
            while (recent.TryPeek(out var oldest) && oldest <= now - AttemptWindow)
                recent.Dequeue();
            if (ticket.HasValue)
            {
                var owner = tickets.Get<string>(ticket.Value);
                tickets.Remove(ticket.Value);
                if (owner != key) return (false, true);
            }
            else if (answer is not null)
            {
                if (!ConsumeAnswer(key, answer)) return (false, true);
            }
            else if (recent.Count >= Threshold)
                return (false, true);

            // Count before checking credentials so parallel requests share the same allowance.
            if (recent.Count == Threshold) recent.Dequeue();
            recent.Enqueue(now);
            attempts.Set(key, recent, Entry(AttemptWindow));
            if (answer is null && ticket is null && !attempts.TryGetValue(key, out _)) return (false, true);
            return (true, recent.Count >= Threshold);
        }
    }

    public void ClearAttempts(string username)
    {
        lock (gate) attempts.Remove(AccountKey(username));
    }

    private static string AccountKey(string username) => username.Trim().ToLowerInvariant();
    private static MemoryCacheEntryOptions Entry(TimeSpan duration) =>
        new() { Size = 1, AbsoluteExpirationRelativeToNow = duration };

    public void Dispose()
    {
        attempts.Dispose();
        challenges.Dispose();
        tickets.Dispose();
    }
}
