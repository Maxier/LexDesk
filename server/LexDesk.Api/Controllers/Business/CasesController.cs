using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/cases")]
public sealed class CasesController(IWorkspaceService workspace) : BusinessModuleController(workspace, "cases")
{
}
