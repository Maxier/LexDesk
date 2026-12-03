using LexDesk.Contracts.Business;

namespace LexDesk.Repositories.Abstractions;

public interface ILedgerImportRepository
{
    Task<ImportBatch> StageAsync(Guid firm, Guid actor, string name, string hash, byte[] contents, IReadOnlyList<ImportRow> rows, CancellationToken ct);
    Task<IReadOnlyList<ImportBatchSummary>> RecentAsync(Guid firm, Guid actor, CancellationToken ct);
    Task<StoredFile?> SourceAsync(Guid firm, Guid actor, Guid id, CancellationToken ct);
    Task<ImportBatch?> FindAsync(Guid firm, Guid actor, Guid id, CancellationToken ct);
}
