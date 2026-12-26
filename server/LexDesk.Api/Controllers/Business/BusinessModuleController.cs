using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Business;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[ApiController, Authorize, ServiceFilter(typeof(ConfigurationRequestFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public abstract class BusinessModuleController(IWorkspaceService workspace, string module) : ControllerBase
{
    protected IWorkspaceService Workspace { get; } = workspace;

    [HttpGet("pages/{page}")]
    public Task<System.Text.Json.JsonElement> Query(string page, CancellationToken ct)
    {
        var filters = new Dictionary<string, string> { ["page"] = page };
        foreach (var key in new[] { "from", "to", "team", "type", "group" }) filters[key] = Request.Query[key].ToString();
        if (page is "firmAnalytics" or "lawyerAnalytics") filters["months"] = Request.Query["months"].ToString();
        return Workspace.QueryAsync(HttpContext.SessionAccount(), module, filters, ct);
    }

    private Dictionary<string,string> LedgerFilters(string page)
    {
        var filters = new Dictionary<string,string> { ["page"] = page };
        foreach (var key in new[] { "word","status","type","from","to","team","person","dep","role","rangeDay",
            "scope","year","purpose","fund","dateField","caseId","current","pageSize","format","group" })
            if (Request.Query.TryGetValue(key,out var value)) filters[key] = value.ToString();
        return filters;
    }

    [HttpGet("pages/{page}/list")]
    public Task<System.Text.Json.JsonElement> List(string page, CancellationToken ct)
    {
        var filters = LedgerFilters(page);
        filters["intent"] = "list";
        return Workspace.QueryAsync(HttpContext.SessionAccount(),module,filters,ct);
    }

    [HttpGet("pages/{page}/export")]
    public async Task<IActionResult> Export(string page, CancellationToken ct)
    {
        var file = await Workspace.ExportAsync(HttpContext.SessionAccount(),module,LedgerFilters(page),ct);
        return File(file.Contents,file.MediaType,file.Filename);
    }

    [HttpPost("commands/approval-preview"), RequestSizeLimit(1_048_576)]
    public async Task<IActionResult> Preview(BusinessCommand command, CancellationToken ct) =>
        Ok(new { plan = await Workspace.PreviewAsync(HttpContext.SessionAccount(), module, command, ct) });

    [HttpGet("commands/{id:guid}")]
    public Task<CommandProgress> Status(Guid id, CancellationToken ct) =>
        Workspace.CommandAsync(HttpContext.SessionAccount(),id,ct);

    [HttpPost("commands"), RequestSizeLimit(1_048_576)]
    public async Task<IActionResult> Execute(CommandRequest request, CancellationToken ct)
    {
        var progress = await Workspace.ExecuteAsync(HttpContext.SessionAccount(), module, request, ct);
        return progress is null ? NoContent() : Accepted(progress);
    }
}
