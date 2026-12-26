using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Business;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController, Authorize, Route("api/oa"), ServiceFilter(typeof(ConfigurationRequestFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class WorkspaceController(IWorkspaceService workspace) : ControllerBase
{
    [HttpGet("workspace")]
    public Task<WorkspaceView> Read(CancellationToken ct) => workspace.ReadAsync(HttpContext.SessionAccount(), ct);

    [HttpPost("attachments"), RequestSizeLimit(538_000_000), RequestFormLimits(MultipartBodyLengthLimit = 537_000_000)]
    public async Task<IActionResult> Upload(IFormFile file, [FromForm] string? originalName, CancellationToken ct)
    {
        using var stream = file.OpenReadStream();
        return Ok(new
        {
            key = await workspace.UploadAsync(HttpContext.SessionAccount(), string.IsNullOrWhiteSpace(originalName) ? file.FileName : originalName,
            file.ContentType, stream, file.Length, ct)
        });
    }

    [HttpGet("attachments/{id:guid}")]
    public async Task<IActionResult> Download(Guid id, CancellationToken ct)
    {
        var file = await workspace.DownloadAsync(HttpContext.SessionAccount(), id, ct);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(file.Contents, file.MediaType, file.Filename);
    }
}
