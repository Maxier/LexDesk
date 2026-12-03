using LexDesk.Contracts.Business;

namespace LexDesk.Repositories.Abstractions;

public interface IArchiveLoanRepository
{
    Task<IReadOnlyList<ArchiveMaterial>> FilesAsync(Guid firm, Guid borrower, string loan, CancellationToken ct);
    Task<AttachmentFile?> DownloadAsync(Guid firm, Guid borrower, string loan, Guid file, CancellationToken ct);
}
