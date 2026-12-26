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

    public async Task<LexDesk.Contracts.Business.OperationsHealth> OperationsAsync(CancellationToken ct)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(6));
        await using var cmd=source.CreateCommand("""
            SELECT coalesce((SELECT heartbeat>now()-interval '60 seconds' FROM wf_worker_health WHERE worker='intake-flow'),false),
                (SELECT last_success FROM wf_worker_health WHERE worker='intake-flow'),
                count(*),count(*) FILTER (WHERE suspended_at IS NOT NULL),min(created_at),
                (SELECT object_key FROM oa_attachment WHERE object_key IS NOT NULL ORDER BY created_at DESC LIMIT 1)
            FROM wf_intake_command WHERE finished_at IS NULL
            """);
        await using var r=await cmd.ExecuteReaderAsync(timeout.Token);
        await r.ReadAsync(timeout.Token);
        var result=new LexDesk.Contracts.Business.OperationsHealth(r.GetBoolean(0),false,r.GetInt64(2),r.GetInt64(3),
            r.IsDBNull(1)?null:r.GetDateTime(1),r.IsDBNull(4)?null:r.GetDateTime(4));
        string? sample=r.IsDBNull(5)?null:r.GetString(5);
        await r.CloseAsync();
        try
        {
            await files.CheckAsync(sample,timeout.Token);
            return result with {StorageOnline=true};
        }
        catch(Exception) when (!ct.IsCancellationRequested) { return result; }
    }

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
