using StackExchange.Redis;
namespace LexDesk.Repositories.Business;

internal sealed class WorkspaceCache : IWorkspaceCache, IDisposable
{
    private readonly Lazy<Task<ConnectionMultiplexer>>? connection;
    internal WorkspaceCache(string? endpoint)
    {
        if (string.IsNullOrWhiteSpace(endpoint)) return;
        var options = ConfigurationOptions.Parse(endpoint);
        options.AbortOnConnectFail = false;
        options.ConnectTimeout = 1500;
        options.AsyncTimeout = 1500;
        connection = new(() => ConnectionMultiplexer.ConnectAsync(options));
    }
    public async Task<string?> GetAsync(string key)
    {
        if (connection is null) return null;
        try { return await (await connection.Value).GetDatabase().StringGetAsync(key); }
        catch (RedisException) { return null; }
    }
    public async Task SetAsync(string key, string value)
    {
        if (connection is null) return;
        try { await (await connection.Value).GetDatabase().StringSetAsync(key, value, TimeSpan.FromMinutes(2)); }
        catch (RedisException) { /* PostgreSQL remains authoritative during cache downtime. */ }
    }
    public void Dispose()
    {
        if (connection is { IsValueCreated: true } && connection.Value.IsCompletedSuccessfully) connection.Value.Result.Dispose();
    }
}
