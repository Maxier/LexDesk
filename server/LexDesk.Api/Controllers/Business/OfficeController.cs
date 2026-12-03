using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/office")]
public sealed class OfficeController(IWorkspaceService workspace) : BusinessModuleController(workspace, "office")
{
}
