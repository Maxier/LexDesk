using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Business;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController, Authorize, Route("api/oa/settings/import-batches"), ServiceFilter(typeof(ConfigurationRequestFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class LedgerImportsController(ILedgerImportService imports) : ControllerBase
{
    [HttpGet]
    public Task<IReadOnlyList<ImportBatchSummary>> Recent(CancellationToken ct) => imports.RecentAsync(HttpContext.SessionAccount(), ct);

    [HttpGet("{id:guid}/source")]
    public async Task<IActionResult> Source(Guid id, CancellationToken ct)
    {
        var original = await imports.SourceAsync(HttpContext.SessionAccount(), id, ct);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(original.Contents, original.MediaType, original.Filename);
    }

    [HttpGet("template")]
    public async Task<IActionResult> Template([FromQuery] bool casesOnly, CancellationToken ct) => File(await imports.TemplateAsync(HttpContext.SessionAccount(), casesOnly, ct),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", casesOnly ? "历史案件台账模板.xlsx" : "历史台账导入模板.xlsx");

    [HttpPost, RequestSizeLimit(5_500_000)]
    public async Task<ImportBatch> Preview(IFormFile file, [FromQuery] bool casesOnly, CancellationToken ct)
    {
        using var stream = file.OpenReadStream();
        return await imports.PreviewAsync(HttpContext.SessionAccount(), file.FileName, stream, casesOnly, ct);
    }

    [HttpGet("{id:guid}")]
    public Task<ImportBatch> Get(Guid id, CancellationToken ct) => imports.GetAsync(HttpContext.SessionAccount(), id, ct);

    [HttpPost("{id:guid}/confirm")]
    public Task<ImportBatch> Confirm(Guid id, CancellationToken ct) => imports.ConfirmAsync(HttpContext.SessionAccount(), id, ct);
}
