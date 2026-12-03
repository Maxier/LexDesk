using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/work")]
public sealed class WorkController(IWorkspaceService workspace) : BusinessModuleController(workspace, "work")
{
}
