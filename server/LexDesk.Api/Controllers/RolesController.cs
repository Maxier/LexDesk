using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Authorize]
[ServiceFilter(typeof(ConfigurationRequestFilter))]
[Route("api/config/roles")]
public sealed class RolesController(IRoleService roles) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<RoleCatalog>> List() =>
        Ok(await roles.ListAsync(HttpContext.SessionAccount()));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<FirmRole>> Find(Guid id)
    {
        var role = await roles.FindAsync(HttpContext.SessionAccount(), id);
        return role is null ? NotFound() : Ok(role);
    }

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Save(Guid id, EditRole request) =>
        Ok(await roles.SaveAsync(HttpContext.SessionAccount(), id, request));

    [HttpDelete("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Delete(Guid id, [FromQuery] int revision) =>
        Ok(await roles.DeleteAsync(HttpContext.SessionAccount(), id, revision));
}
