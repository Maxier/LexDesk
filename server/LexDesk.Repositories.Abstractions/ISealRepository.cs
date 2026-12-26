using LexDesk.Contracts.Business;
namespace LexDesk.Repositories.Abstractions;

public interface ISealRepository
{
    Task SetOpinionSealAsync(Guid firm, Guid actor, Guid id, int revision, bool selected, CancellationToken ct);
    Task<IReadOnlyList<SealEntry>> ListAsync(Guid firm, bool activeOnly, string? category, CancellationToken ct);
    Task<SealImage?> GetAsync(Guid firm, Guid id, CancellationToken ct);
    Task DeleteAsync(Guid firm, Guid actor, Guid id, int revision, CancellationToken ct);
    Task<SealEntry> SaveAsync(Guid firm, Guid actor, Guid id, int revision, string name, string category,
        bool enabled, SealUpload? image, CancellationToken ct);
}
