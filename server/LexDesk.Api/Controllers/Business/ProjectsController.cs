using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/projects")]
public sealed class ProjectsController(IWorkspaceService workspace) : BusinessModuleController(workspace, "projects")
{
}
