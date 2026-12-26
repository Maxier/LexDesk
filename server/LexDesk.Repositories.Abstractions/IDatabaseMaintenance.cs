namespace LexDesk.Repositories.Abstractions;

public interface IDatabaseMaintenance
{
    Task MigrateAsync();
    Task SeedDevelopmentAsync(string administratorHash, string lawyerHash);
    Task<LexDesk.Contracts.Business.OperationsHealth> OperationsAsync(CancellationToken ct);
    Task<bool> IsReadyAsync(CancellationToken cancellationToken);
}
