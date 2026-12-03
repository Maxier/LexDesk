namespace LexDesk.Repositories.Abstractions;

public interface IFileObjectStore
{
    Task WriteAsync(string key, Stream data, CancellationToken ct);
    Task<Stream> OpenAsync(string key, CancellationToken ct);
}
