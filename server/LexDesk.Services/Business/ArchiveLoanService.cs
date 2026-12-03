using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Business;

internal sealed class ArchiveLoanService(IArchiveLoanRepository archive, IWorkspaceService workspace) : IArchiveLoanService
{
    private async Task RequireLoan(Account actor, string id, CancellationToken ct)
    {
        var loans = await workspace.QueryAsync(actor, "archives", new() { ["page"] = "loans" }, ct);
        if (!loans.EnumerateArray().Any(r => r.GetProperty("id").GetString() == id
            && r.GetProperty("owner").GetString() == actor.Id.ToString()
            && r.GetProperty("data").GetProperty("type").GetString() == "电子阅卷" && r.GetProperty("status").GetString() == "借阅中"))
            throw new ApplicationFault(FaultKind.NotFound, "没有可查阅的电子借阅单");
    }
    public async Task<IReadOnlyList<ArchiveMaterial>> FilesAsync(Account actor, string loan, CancellationToken ct)
    {
        await RequireLoan(actor, loan, ct);
        return await archive.FilesAsync(actor.FirmId, actor.Id, loan, ct);
    }
    public async Task<AttachmentFile> DownloadAsync(Account actor, string loan, Guid file, CancellationToken ct)
    {
        await RequireLoan(actor, loan, ct);
        return await archive.DownloadAsync(actor.FirmId, actor.Id, loan, file, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "材料不存在或借阅已到期");
    }
}
