using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/settings")]
public sealed class SettingsController(IWorkspaceService workspace) : BusinessModuleController(workspace, "settings")
{
}
