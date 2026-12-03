using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Abstractions;

public interface ILedgerImportService
{
    Task<byte[]> TemplateAsync(Account actor, CancellationToken ct);
    Task<IReadOnlyList<ImportBatchSummary>> RecentAsync(Account actor, CancellationToken ct);
    Task<StoredFile> SourceAsync(Account actor, Guid id, CancellationToken ct);
    Task<ImportBatch> PreviewAsync(Account actor, string filename, Stream workbook, CancellationToken ct);
    Task<ImportBatch> GetAsync(Account actor, Guid batch, CancellationToken ct);
    Task<ImportBatch> ConfirmAsync(Account actor, Guid batch, CancellationToken ct);
}
