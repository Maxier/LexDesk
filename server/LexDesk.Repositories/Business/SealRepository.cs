using LexDesk.Common;
using LexDesk.Contracts.Business;
using Npgsql;
using NpgsqlTypes;

namespace LexDesk.Repositories.Business;

internal sealed class SealRepository(NpgsqlDataSource db, IFileObjectStore files) : ISealRepository
{
    private const string Fields = "id,name,category,enabled,revision,updated_at,opinion_default";
    private static SealEntry Entry(NpgsqlDataReader r) => new(r.GetGuid(0), r.GetString(1), r.GetString(2),
        r.GetBoolean(3), r.GetInt32(4), r.GetDateTime(5), r.GetBoolean(6));

    public async Task<IReadOnlyList<SealEntry>> ListAsync(Guid firm, bool activeOnly, string? category, CancellationToken ct)
    {
        await using var cmd = db.CreateCommand($"SELECT {Fields} FROM oa_seal WHERE deleted_at IS NULL AND firm_id=@firm AND (NOT @active OR enabled) AND (@category IS NULL OR category=@category) ORDER BY enabled DESC,name,id");
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("active", activeOnly);
        cmd.Parameters.Add("category", NpgsqlDbType.Text).Value = (object?)category ?? DBNull.Value;
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        List<SealEntry> rows = [];
        while (await reader.ReadAsync(ct)) rows.Add(Entry(reader));
        return rows;
    }

    public async Task<SealImage?> GetAsync(Guid firm, Guid id, CancellationToken ct)
    {
        await using var cmd = db.CreateCommand($"SELECT {Fields},image_key,media_type FROM oa_seal WHERE deleted_at IS NULL AND firm_id=@firm AND id=@id");
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("id", id);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        return await r.ReadAsync(ct) ? new(Entry(r), r.GetString(7), r.GetString(8)) : null;
    }

    public async Task SetOpinionSealAsync(Guid firm, Guid actor, Guid id, int revision, bool selected, CancellationToken ct)
    {
        await using var dbConnection = await db.OpenConnectionAsync(ct);
        await using var tx = await dbConnection.BeginTransactionAsync(ct);
        await using var guard = new NpgsqlCommand("""
            SELECT pg_advisory_xact_lock(hashtextextended(@firm::text,0));
            UPDATE oa_seal SET opinion_default=false,revision=revision+1,updated_by=@actor,updated_at=now()
             WHERE firm_id=@firm AND opinion_default AND id<>@id AND @selected;
            """,dbConnection,tx);
        guard.Parameters.AddWithValue("firm",firm);
        guard.Parameters.AddWithValue("actor",actor);
        guard.Parameters.AddWithValue("id",id);
        guard.Parameters.AddWithValue("selected",selected);
        await guard.ExecuteNonQueryAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            UPDATE oa_seal SET opinion_default=@selected,revision=revision+1,updated_by=@actor,updated_at=now()
             WHERE firm_id=@firm AND id=@id AND revision=@revision AND deleted_at IS NULL
               AND (enabled OR NOT @selected)
            """,dbConnection,tx);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("actor",actor);
        cmd.Parameters.AddWithValue("id",id);
        cmd.Parameters.AddWithValue("revision",revision);
        cmd.Parameters.AddWithValue("selected",selected);
        if (await cmd.ExecuteNonQueryAsync(ct)!=1)
            throw new ApplicationFault(FaultKind.Conflict,"印章已停用或发生变更，请刷新后重试");
        await tx.CommitAsync(ct);
    }

    public async Task DeleteAsync(Guid firm, Guid actor, Guid id, int revision, CancellationToken ct)
    {
        await using var cmd = db.CreateCommand("""
            UPDATE oa_seal SET deleted_at=now(),enabled=false,opinion_default=false,updated_at=now(),updated_by=@actor,revision=revision+1
            WHERE firm_id=@firm AND id=@id AND revision=@revision AND deleted_at IS NULL
            """);
        cmd.Parameters.AddWithValue("firm",firm);
        cmd.Parameters.AddWithValue("actor",actor);
        cmd.Parameters.AddWithValue("id",id);
        cmd.Parameters.AddWithValue("revision",revision);
        if (await cmd.ExecuteNonQueryAsync(ct)!=1) throw new ApplicationFault(FaultKind.Conflict,"印章已变更，请刷新列表。");
    }

    public async Task<SealEntry> SaveAsync(Guid firm, Guid actor, Guid id, int revision, string name, string category,
        bool enabled, SealUpload? image, CancellationToken ct)
    {
        var sql = revision == 0
            ? "INSERT INTO oa_seal(firm_id,id,name,category,enabled,image_key,media_type,updated_by,revision) VALUES(@firm,@id,@name,@category,@enabled,@image,@type,@actor,1)"
            : "UPDATE oa_seal SET name=@name,category=@category,enabled=@enabled,opinion_default=opinion_default AND @enabled,image_key=coalesce(@image,image_key),media_type=coalesce(@type,media_type),updated_by=@actor,updated_at=now(),revision=revision+1 WHERE firm_id=@firm AND id=@id AND revision=@revision AND deleted_at IS NULL";
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var tx = await connection.BeginTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand(sql + " RETURNING " + Fields, connection, tx);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("actor", actor);
        cmd.Parameters.AddWithValue("revision", revision);
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.AddWithValue("category", category);
        cmd.Parameters.AddWithValue("enabled", enabled);
        cmd.Parameters.Add("image", NpgsqlDbType.Text).Value = (object?)image?.Key ?? DBNull.Value;
        cmd.Parameters.Add("type", NpgsqlDbType.Text).Value = (object?)image?.MediaType ?? DBNull.Value;
        try
        {
            SealEntry saved;
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct)) throw new ApplicationFault(FaultKind.Conflict, "印章已更新，请刷新后重新编辑");
                saved = Entry(reader);
            }
            if (image is not null)
            {
                using var stream = new MemoryStream(image.Contents);
                await files.WriteAsync(image.Key, stream, ct);
            }
            await tx.CommitAsync(ct);
            return saved;
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            throw new ApplicationFault(FaultKind.Conflict, "印章名称或记录已存在");
        }
    }
}
