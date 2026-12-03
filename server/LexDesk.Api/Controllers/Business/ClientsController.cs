using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/clients")]
public sealed class ClientsController(IWorkspaceService workspace) : BusinessModuleController(workspace, "clients")
{
}
