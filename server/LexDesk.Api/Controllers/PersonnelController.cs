using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Authorize]
[ServiceFilter(typeof(ConfigurationRequestFilter))]
[Route("api/config/people")]
public sealed class PersonnelController(IPersonnelService people) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<PersonnelCatalog>> List() =>
        Ok(await people.ListAsync(HttpContext.SessionAccount()));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PersonnelEntry>> Find(Guid id)
    {
        var person = await people.FindAsync(HttpContext.SessionAccount(), id);
        return person is null ? NotFound() : Ok(person);
    }

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Save(Guid id, EditPersonnel request) =>
        Ok(await people.SaveAsync(HttpContext.SessionAccount(), id, request));

    [HttpDelete("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Delete(Guid id, [FromQuery] int revision) =>
        Ok(await people.DeleteAsync(HttpContext.SessionAccount(), id, revision));
}
