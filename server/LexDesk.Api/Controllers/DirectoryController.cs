using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Authorize]
[ServiceFilter(typeof(ConfigurationRequestFilter))]
[Route("api/config/directory")]
public sealed class DirectoryController(IDirectoryService directory) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<List<MemberOption>>> List() =>
        Ok(await directory.ListAsync(HttpContext.SessionAccount()));
}
