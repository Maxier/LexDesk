using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Abstractions;

public interface IArchiveLoanService
{
    Task<IReadOnlyList<ArchiveMaterial>> FilesAsync(Account actor, string loan, CancellationToken ct);
    Task<AttachmentFile> DownloadAsync(Account actor, string loan, Guid file, CancellationToken ct);
}
