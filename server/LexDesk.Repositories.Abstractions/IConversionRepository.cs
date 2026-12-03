using LexDesk.Contracts.Business;

namespace LexDesk.Repositories.Abstractions;

public interface IConversionRepository
{
    Task<DocumentConversion> SaveAsync(Guid firm, Guid user, string original, string result, byte[]? bytes, string? error, CancellationToken ct);
    Task<IReadOnlyList<DocumentConversion>> HistoryAsync(Guid firm, Guid user, int offset, CancellationToken ct);
    Task<StoredFile?> DownloadAsync(Guid firm, Guid user, Guid id, CancellationToken ct);
}
