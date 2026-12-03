using System.Collections.ObjectModel;
using LexDesk.Entities.Identity;
using LexDesk.Contracts.Configuration;

namespace LexDesk.Repositories.Abstractions;

public interface IConfigurationRepository
{
    Task<List<string>> ListPermissionsAsync(Account actor);
    Task<T> InFirmWriteTransactionAsync<T>(Guid firmId, Func<Task<T>> operation);
    Task RecordChangeAsync(Account actor, string action, Guid targetId, int revision,
        Dictionary<string,string>? before = null, Dictionary<string,string>? after = null);
}
