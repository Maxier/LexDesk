using Npgsql;

namespace LexDesk.Repositories.Data;

internal sealed class DatabaseMaintenance(NpgsqlDataSource source, IFileObjectStore files) : IDatabaseMaintenance
{
    public async Task MigrateAsync()
    {
        await Migrations.ApplyAsync(source);
        await Business.ObjectFiles.MigrateAsync(source, files);
    }

    public Task SeedDevelopmentAsync(string administratorHash, string lawyerHash) =>
        DevelopmentData.SeedAsync(source, administratorHash, lawyerHash);

    public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            await using var command = source.CreateCommand("SELECT 1");
            await command.ExecuteScalarAsync(timeout.Token);
            return true;
        }
        catch (Exception error) when (!cancellationToken.IsCancellationRequested &&
            error is NpgsqlException or TimeoutException or OperationCanceledException)
        {
            return false;
        }
    }
}
