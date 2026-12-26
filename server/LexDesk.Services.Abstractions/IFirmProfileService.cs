using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Abstractions;

public interface IFirmProfileService
{
    Task<RevisionResult> SaveAsync(Account actor, EditFirmProfile input, IReadOnlyList<FirmTemplate> files);
    Task<FirmTemplate> DownloadAsync(Account actor, string key, bool standard);
}
