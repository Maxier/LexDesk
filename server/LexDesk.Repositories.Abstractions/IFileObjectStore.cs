namespace LexDesk.Repositories.Abstractions;

public interface IFileObjectStore
{
    Task CheckAsync(string? sample,CancellationToken ct);
    Task WriteAsync(string key, Stream data, CancellationToken ct);
    Task<Stream> OpenAsync(string key, CancellationToken ct);
}
