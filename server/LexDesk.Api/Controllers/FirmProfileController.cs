using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Services.Abstractions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController, Authorize, Route("api/oa/settings/firm-profile"), ServiceFilter(typeof(ConfigurationRequestFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class FirmProfileController(IFirmProfileService profiles) : ControllerBase
{
    [HttpPost, RequestSizeLimit(16 * 1024 * 1024)]
    public async Task<RevisionResult> Save([FromForm] EditFirmProfile input, CancellationToken ct)
    {
        var files = new List<FirmTemplate>();
        foreach (var file in Request.Form.Files)
        {
            if (file.Length is <= 0 or > 5 * 1024 * 1024 || files.Count >= 3)
                throw new ApplicationFault(FaultKind.InvalidInput,"最多上传三份非空 Word 模板，每份不超过 5 MB。");
            using var stream = new MemoryStream();
            await file.CopyToAsync(stream,ct);
            files.Add(new(file.Name,Path.GetFileName(file.FileName.Replace('\\','/')),stream.ToArray()));
        }
        return await profiles.SaveAsync(HttpContext.SessionAccount(), input, files);
    }

    [HttpGet("templates/{key}")]
    public async Task<IActionResult> Download(string key, [FromQuery] bool standard)
    {
        var file = await profiles.DownloadAsync(HttpContext.SessionAccount(), key, standard);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(file.Content, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", file.Filename);
    }
}
