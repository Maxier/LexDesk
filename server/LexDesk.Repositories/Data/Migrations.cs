using System.Security.Cryptography;
using System.Text;
using Npgsql;

namespace LexDesk.Repositories.Data;

internal static class Migrations
{
    public static async Task ApplyAsync(NpgsqlDataSource source)
    {
        await using var connection = await source.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        async Task ExecuteAsync(string sql)
        {
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            await command.ExecuteNonQueryAsync();
        }

        await ExecuteAsync("SELECT pg_advisory_xact_lock(1280853059)");
        await ExecuteAsync("""
            CREATE TABLE IF NOT EXISTS schema_migration (
                name text PRIMARY KEY, checksum text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
            """);
        var assembly = typeof(Migrations).Assembly;
        var scripts = assembly.GetManifestResourceNames().Where(n => n.EndsWith(".sql", StringComparison.Ordinal)).Order(StringComparer.Ordinal);
        foreach (var name in scripts)
        {
            using var reader = new StreamReader(assembly.GetManifestResourceStream(name)!);
            var sql = (await reader.ReadToEndAsync()).ReplaceLineEndings("\n");
            var checksum = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sql)));
            await using var lookup = new NpgsqlCommand("SELECT checksum FROM schema_migration WHERE name = $1", connection, transaction);
            lookup.Parameters.Add(new() { Value = name });
            var prior = await lookup.ExecuteScalarAsync();
            if (prior is string existing)
            {
                if (existing != checksum) throw new InvalidOperationException($"已执行的迁移发生变更：{name}");
                continue;
            }

            await ExecuteAsync(sql);
            await using var record = new NpgsqlCommand("INSERT INTO schema_migration(name, checksum) VALUES ($1,$2)", connection, transaction);
            record.Parameters.Add(new() { Value = name });
            record.Parameters.Add(new() { Value = checksum });
            await record.ExecuteNonQueryAsync();
        }
        await transaction.CommitAsync();
    }
}
