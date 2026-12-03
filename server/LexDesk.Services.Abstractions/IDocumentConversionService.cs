using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Abstractions;

public interface IDocumentConversionService
{
    Task<DocumentConversion> ConvertAsync(Account actor, string name, Stream stream, long length, CancellationToken ct);
    Task<IReadOnlyList<DocumentConversion>> HistoryAsync(Account actor, int offset, CancellationToken ct);
    Task<StoredFile> DownloadAsync(Account actor, Guid id, CancellationToken ct);
}
