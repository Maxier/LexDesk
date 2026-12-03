using LexDesk.Api.Identity;
using LexDesk.Contracts.Business;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/archives")]
public sealed class ArchivesController(IWorkspaceService workspace, IArchiveLoanService archive) : BusinessModuleController(workspace, "archives")
{
    [HttpGet("loans/{loan}/files")]
    public Task<IReadOnlyList<ArchiveMaterial>> Files(string loan, CancellationToken ct) =>
        archive.FilesAsync(HttpContext.SessionAccount(),loan,ct);

    [HttpGet("loans/{loan}/files/{id:guid}")]
    public async Task<IActionResult> Download(string loan, Guid id, CancellationToken ct)
    {
        var file = await archive.DownloadAsync(HttpContext.SessionAccount(),loan,id,ct);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(file.Contents,file.MediaType,file.Filename);
    }
}
