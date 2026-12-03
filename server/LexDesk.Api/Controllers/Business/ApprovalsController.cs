using Microsoft.AspNetCore.Mvc;
using LexDesk.Api.Identity;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/approval")]
public sealed class ApprovalsController(IWorkspaceService workspace) : BusinessModuleController(workspace, "approval")
{
    [HttpGet("instances/{instance}/progress")]
    public Task<System.Text.Json.Nodes.JsonObject> Progress(string instance, CancellationToken ct) =>
        Workspace.ProgressAsync(HttpContext.SessionAccount(), instance, ct);
}
