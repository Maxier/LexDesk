using Amazon.S3;
using Amazon.S3.Model;
using Amazon.S3.Util;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace LexDesk.Repositories.Business;

internal sealed class MinioFileStore(IConfiguration config) : IFileObjectStore, IDisposable
{
    private readonly string bucket = config["Storage:Bucket"] ?? "lexdesk-files";
    private readonly Lazy<AmazonS3Client> client = new(() => new AmazonS3Client(
        config["Storage:AccessKey"] ?? "lexdesk-storage",
        config["Storage:SecretKey"] ?? throw new InvalidOperationException("缺少 MinIO 存储凭据"),
        new AmazonS3Config { ServiceURL = config["Storage:Endpoint"] ?? "http://127.0.0.1:19000",
            ForcePathStyle = true, AuthenticationRegion = "us-east-1" }));
    private readonly SemaphoreSlim setup = new(1);
    private volatile bool ready;

    public async Task CheckAsync(string? sample,CancellationToken ct)
    {
        if (sample is null)
        {
            // Fresh installations create the private bucket on first upload.
            await client.Value.ListBucketsAsync(new ListBucketsRequest(),ct);
            return;
        }
        using var result=await client.Value.GetObjectAsync(new GetObjectRequest {
            BucketName=bucket,Key=sample,ByteRange=new ByteRange(0,0) },ct);
        if(await result.ResponseStream.ReadAsync(new byte[1],ct)!=1) throw new IOException("附件读取失败");
    }

    public async Task WriteAsync(string key, Stream data, CancellationToken ct)
    {
        if (!ready)
        {
            await setup.WaitAsync(ct);
            try
            {
                if (!ready && !await AmazonS3Util.DoesS3BucketExistV2Async(client.Value, bucket))
                {
                    try { await client.Value.PutBucketAsync(new PutBucketRequest { BucketName = bucket }, ct); }
                    catch (AmazonS3Exception e) when (e.ErrorCode == "BucketAlreadyOwnedByYou") { }
                }
                ready = true;
            }
            finally { setup.Release(); }
        }
        await client.Value.PutObjectAsync(new PutObjectRequest { BucketName = bucket, Key = key, InputStream = data,
            AutoCloseStream = false, AutoResetStreamPosition = false, UseChunkEncoding = false }, ct);
    }

    public async Task<Stream> OpenAsync(string key, CancellationToken ct)
    {
        var response = await client.Value.GetObjectAsync(bucket, key, ct);
        return response.ResponseStream;
    }

    public void Dispose() { if (client.IsValueCreated) client.Value.Dispose(); setup.Dispose(); }
}

internal static class ObjectFiles
{
    public static async Task<byte[]> ReadBytesAsync(NpgsqlDataReader row, int keyColumn, int legacyColumn, IFileObjectStore files, CancellationToken ct)
    {
        if (row.IsDBNull(keyColumn)) return row.GetFieldValue<byte[]>(legacyColumn);
        await using var stream = await files.OpenAsync(row.GetString(keyColumn), ct);
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer, ct);
        return buffer.ToArray();
    }

    public static async Task MigrateAsync(NpgsqlDataSource db, IFileObjectStore files, bool attachmentsOnly = false, CancellationToken ct = default)
    {
        foreach (var (table, column, group) in new[] { ("oa_attachment","contents","attachments"),
            ("oa_import_batch","source_file","imports"), ("oa_document_conversion","contents","conversions") })
        {
            if (attachmentsOnly && table != "oa_attachment") continue;
            while (!ct.IsCancellationRequested)
            {
                await using var connection = await db.OpenConnectionAsync(ct);
                await using var tx = await connection.BeginTransactionAsync(ct);
                await using var read = new NpgsqlCommand($"SELECT id,firm_id,{column} FROM {table} WHERE {column} IS NOT NULL LIMIT 1 FOR UPDATE SKIP LOCKED", connection, tx);
                await using var row = await read.ExecuteReaderAsync(ct);
                if (!await row.ReadAsync(ct)) break;
                var id = row.GetGuid(0);
                var key = $"{row.GetGuid(1)}/{group}/{id}";
                var bytes = row.GetFieldValue<byte[]>(2);
                await row.DisposeAsync();
                await files.WriteAsync(key, new MemoryStream(bytes), ct);
                await using var copy = await files.OpenAsync(key, ct);
                var restoredHash = await System.Security.Cryptography.SHA256.HashDataAsync(copy, ct);
                if (!System.Security.Cryptography.SHA256.HashData(bytes).SequenceEqual(restoredHash))
                    throw new IOException("MinIO 文件校验失败");
                await using var update = new NpgsqlCommand($"UPDATE {table} SET object_key=$1,{column}=NULL WHERE id=$2", connection, tx);
                update.Parameters.Add(new() { Value=key });
                update.Parameters.Add(new() { Value=id });
                await update.ExecuteNonQueryAsync(ct);
                await tx.CommitAsync(ct);
            }
        }
    }
}

// The workflow transaction makes a generated original immediately downloadable.
// Keep the database copy until the object storage copy passes the hash check.
internal sealed class AttachmentWorker(NpgsqlDataSource db, IFileObjectStore files, ILogger<AttachmentWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try { await ObjectFiles.MigrateAsync(db, files, attachmentsOnly: true, ct: stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception ex) { log.LogWarning(ex, "生成的附件暂存于数据库，将重试写入对象存储"); }
        }
    }
}
