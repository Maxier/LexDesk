using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/reports")]
public sealed class ReportsController(IWorkspaceService workspace) : BusinessModuleController(workspace, "reports")
{
}
