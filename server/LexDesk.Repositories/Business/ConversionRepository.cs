using LexDesk.Contracts.Business;
using Npgsql;
using NpgsqlTypes;

namespace LexDesk.Repositories.Business;

internal sealed class ConversionRepository(NpgsqlDataSource db, IFileObjectStore files) : IConversionRepository
{
    private NpgsqlCommand Command(string sql, Guid firm, Guid user)
    {
        var cmd = db.CreateCommand(sql);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("actor", user);
        return cmd;
    }

    private static DocumentConversion Row(NpgsqlDataReader r) => new(r.GetGuid(0), r.GetString(1), r.GetString(2),
        r.GetDateTime(3), r.IsDBNull(4) ? null : r.GetString(4));

    public async Task<DocumentConversion> SaveAsync(Guid firm, Guid user, string original, string result, byte[]? bytes, string? error, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var key = $"{firm}/conversions/{id}";
        if (bytes != null) await files.WriteAsync(key,new MemoryStream(bytes),ct);
        await using var cmd = Command("""
            INSERT INTO oa_document_conversion(id,firm_id,user_id,source_name,result_name,object_key,error)
            VALUES (@id,@firm,@actor,@original,@result,@bytes,@error)
            RETURNING id,source_name,result_name,created_at,error
            """, firm, user);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("original", original);
        cmd.Parameters.AddWithValue("result", result);
        cmd.Parameters.Add("bytes", NpgsqlDbType.Text).Value = bytes == null ? DBNull.Value : key;
        cmd.Parameters.Add("error", NpgsqlDbType.Text).Value = (object?)error ?? DBNull.Value;
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        await reader.ReadAsync(ct);
        return Row(reader);
    }

    public async Task<IReadOnlyList<DocumentConversion>> HistoryAsync(Guid firm, Guid user, int offset, CancellationToken ct)
    {
        await using var cmd = Command("""
            SELECT id,source_name,result_name,created_at,error FROM oa_document_conversion
            WHERE firm_id=@firm AND user_id=@actor ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET @offset
            """, firm, user);
        cmd.Parameters.AddWithValue("offset", offset);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        List<DocumentConversion> rows = [];
        while (await reader.ReadAsync(ct)) rows.Add(Row(reader));
        return rows;
    }

    public async Task<StoredFile?> DownloadAsync(Guid firm, Guid user, Guid id, CancellationToken ct)
    {
        await using var cmd = Command("""
            SELECT result_name,contents,object_key FROM oa_document_conversion
            WHERE firm_id=@firm AND user_id=@actor AND id=@id AND error IS NULL
            """, firm, user);
        cmd.Parameters.AddWithValue("id", id);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        var name = reader.GetString(0);
        return new(id, name, name.EndsWith(".pdf") ? "application/pdf" :
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document", await ObjectFiles.ReadBytesAsync(reader,2,1,files,ct));
    }
}
