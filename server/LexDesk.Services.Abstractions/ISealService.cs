using LexDesk.Entities.Identity;
using LexDesk.Contracts.Business;
namespace LexDesk.Services.Abstractions;

public record SealPosition(int Page, double Left, double Top, double Width);
public record SealPreview(byte[] Image, int Pages);
public interface ISealService
{
    Task<SealPreview> PreviewAsync(Account actor, string record, int page, CancellationToken ct);
    Task<IReadOnlyList<SealEntry>> ListAsync(Account actor, string? record, CancellationToken ct);
    Task DeleteAsync(Account actor, Guid id, int revision, CancellationToken ct);
    Task<AttachmentFile> ImageAsync(Account actor, Guid id, int revision, string? record, CancellationToken ct);
    Task<SealEntry> SaveAsync(Account actor, Guid id, int revision, string name, string category, bool enabled, byte[]? image, CancellationToken ct);
    Task<string> ApplyAsync(Account actor, string record, SealPosition position, Guid sealId, int revision, CancellationToken ct);
}
