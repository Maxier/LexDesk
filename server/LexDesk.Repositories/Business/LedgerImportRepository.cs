using LexDesk.Contracts.Business;
using Npgsql;
using NpgsqlTypes;
using System.Text.Json;

namespace LexDesk.Repositories.Business;

internal sealed class LedgerImportRepository(NpgsqlDataSource source, IFileObjectStore files) : ILedgerImportRepository
{
    public async Task<ImportBatch> StageAsync(Guid firm, Guid actor, string name, string hash, byte[] contents, IReadOnlyList<ImportRow> rows, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var key = $"{firm}/imports/{id}";
        await files.WriteAsync(key,new MemoryStream(contents),ct);
        await using var db = await source.OpenConnectionAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await using var batch = new NpgsqlCommand("""
            INSERT INTO oa_import_batch(id,firm_id,actor_id,file_name,file_hash,object_key)
            VALUES(@id,@firm,@actor,@name,@hash,@contents) RETURNING created_at
            """, db);
        batch.Parameters.AddWithValue("id", id);
        batch.Parameters.AddWithValue("firm", firm);
        batch.Parameters.AddWithValue("actor", actor);
        batch.Parameters.AddWithValue("name", name);
        batch.Parameters.AddWithValue("hash", hash);
        batch.Parameters.AddWithValue("contents", key);
        var created = (DateTime)(await batch.ExecuteScalarAsync(ct))!;
        await using var writer = await db.BeginBinaryImportAsync("""
            COPY oa_import_batch_row(firm_id,batch_id,row_no,entry_type,original_no,title,amount_text,case_reference,case_id,note,error,expected_text,case_fields)
            FROM STDIN (FORMAT BINARY)
            """, ct);
        foreach (var row in rows)
        {
            await writer.StartRowAsync(ct);
            await writer.WriteAsync(firm, NpgsqlDbType.Uuid, ct);
            await writer.WriteAsync(id, NpgsqlDbType.Uuid, ct);
            await writer.WriteAsync(row.RowNo, NpgsqlDbType.Integer, ct);
            foreach (var cell in new[] { row.EntryType, row.OriginalNo, row.Title, row.Amount, row.CaseReference, row.CaseId, row.Note, row.Error, row.Expected })
            {
                if (cell is null) await writer.WriteNullAsync(ct);
                else await writer.WriteAsync(cell, NpgsqlDbType.Text, ct);
            }
            if (row.CaseFields is null) await writer.WriteNullAsync(ct);
            else await writer.WriteAsync(JsonSerializer.Serialize(row.CaseFields), NpgsqlDbType.Jsonb, ct);
        }
        await writer.CompleteAsync(ct);
        await writer.DisposeAsync();
        await tx.CommitAsync(ct);
        return new(id, name, created, null, rows);
    }

    public async Task<IReadOnlyList<ImportBatchSummary>> RecentAsync(Guid firm, Guid actor, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            SELECT b.id,b.file_name,b.created_at,b.committed_at,count(*)::int,
                   (count(*) FILTER (WHERE r.error<>''))::int
            FROM (SELECT id,file_name,created_at,committed_at FROM oa_import_batch
                  WHERE firm_id=@firm AND actor_id=@actor ORDER BY created_at DESC LIMIT 20) b
            JOIN oa_import_batch_row r ON r.batch_id=b.id AND r.firm_id=@firm
            GROUP BY b.id,b.file_name,b.created_at,b.committed_at ORDER BY b.created_at DESC
            """);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", actor);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        List<ImportBatchSummary> history = [];
        while (await reader.ReadAsync(ct)) history.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetDateTime(2),
            reader.IsDBNull(3) ? null : reader.GetDateTime(3), reader.GetInt32(4), reader.GetInt32(5)));
        return history;
    }

    public async Task<StoredFile?> SourceAsync(Guid firm, Guid actor, Guid id, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("SELECT file_name,source_file,object_key FROM oa_import_batch WHERE firm_id=@firm AND actor_id=@actor AND id=@id");
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", actor);
        cmd.Parameters.AddWithValue("id", id);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? new(id, reader.GetString(0),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", await ObjectFiles.ReadBytesAsync(reader,2,1,files,ct)) : null;
    }

    public async Task<ImportBatch?> FindAsync(Guid firm, Guid actor, Guid id, CancellationToken ct)
    {
        await using var cmd = source.CreateCommand("""
            SELECT b.file_name,b.created_at,b.committed_at,r.row_no,r.entry_type,r.original_no,r.title,r.amount_text,
                   r.case_reference,r.case_id,r.note,r.error,r.expected_text,r.record_id,r.case_fields
            FROM oa_import_batch b JOIN oa_import_batch_row r ON (r.firm_id,r.batch_id)=(b.firm_id,b.id)
            WHERE b.firm_id=@firm AND b.actor_id=@actor AND b.id=@id ORDER BY r.row_no
            """);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", actor);
        cmd.Parameters.AddWithValue("id", id);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        List<ImportRow> rows = [];
        ImportBatch? result = null;
        while (await reader.ReadAsync(ct))
        {
            result ??= new(id, reader.GetString(0), reader.GetDateTime(1), reader.IsDBNull(2) ? null : reader.GetDateTime(2), rows);
            rows.Add(new(reader.GetInt32(3), reader.GetString(4), reader.GetString(5), reader.GetString(6), reader.GetString(7),
                reader.GetString(8), reader.IsDBNull(9) ? null : reader.GetString(9), reader.GetString(10), reader.GetString(11),
                reader.GetString(12), reader.IsDBNull(13) ? null : reader.GetString(13),
                reader.IsDBNull(14) ? null : JsonSerializer.Deserialize<Dictionary<string,string>>(reader.GetString(14))));
        }
        return result;
    }
}
