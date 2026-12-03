namespace LexDesk.Repositories.Abstractions;

public interface IDatabaseMaintenance
{
    Task MigrateAsync();
    Task SeedDevelopmentAsync(string administratorHash, string lawyerHash);
    Task<bool> IsReadyAsync(CancellationToken cancellationToken);
}
