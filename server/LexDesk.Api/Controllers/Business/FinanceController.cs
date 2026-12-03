using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/finance")]
public sealed class FinanceController(IWorkspaceService workspace) : BusinessModuleController(workspace, "finance")
{
}
