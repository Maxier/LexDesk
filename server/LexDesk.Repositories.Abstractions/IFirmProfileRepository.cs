using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IFirmProfileRepository
{
    Task<Dictionary<string,string>> SnapshotAsync(Guid firm);
    Task<bool> SaveAsync(Guid firm, int revision, string name, Dictionary<string,string> profile,
        IReadOnlyList<FirmTemplate> files, string[] reset);
    Task<FirmTemplate?> DownloadAsync(Guid firm, string key);
}
