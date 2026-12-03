using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Business;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController, Authorize, Route("api/oa/work/conversions"), ServiceFilter(typeof(ConfigurationRequestFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class DocumentConversionsController(IDocumentConversionService conversions) : ControllerBase
{
    [HttpGet]
    public Task<IReadOnlyList<DocumentConversion>> History([FromQuery] int offset, CancellationToken ct) =>
        conversions.HistoryAsync(HttpContext.SessionAccount(), offset, ct);

    [HttpPost, RequestSizeLimit(11_000_000)]
    public async Task<DocumentConversion> Convert([FromForm] IFormFile file, CancellationToken ct)
    {
        if (file is null) throw new LexDesk.Common.ApplicationFault(LexDesk.Common.FaultKind.InvalidInput, "请选择文件");
        using var stream = file.OpenReadStream();
        return await conversions.ConvertAsync(HttpContext.SessionAccount(), file.FileName, stream, file.Length, ct);
    }

    [HttpGet("{id:guid}/file")]
    public async Task<IActionResult> Download(Guid id, CancellationToken ct)
    {
        var file = await conversions.DownloadAsync(HttpContext.SessionAccount(), id, ct);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(file.Contents, file.MediaType, file.Filename);
    }
}
