using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Authorize]
[ServiceFilter(typeof(ConfigurationRequestFilter))]
[Route("api/config/forms")]
[Route("api/config/flows/forms")]
public sealed class FormsController(IFormService forms) : ControllerBase
{
    [HttpGet("components")]
    public async Task<ActionResult<List<FormComponent>>> Components() => Ok(await forms.ComponentsAsync(HttpContext.SessionAccount()));

    [HttpGet]
    public async Task<ActionResult<List<FormSummary>>> Forms() => Ok(await forms.FormsAsync(HttpContext.SessionAccount()));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<FormDraft>> Form(Guid id) =>
        await forms.FormAsync(HttpContext.SessionAccount(),id) is { } form ? Ok(form) : NotFound();

    [HttpGet("{id:guid}/versions/{version:int}")]
    public async Task<ActionResult<FormEdition>> FormVersion(Guid id, int version) =>
        await forms.FormVersionAsync(HttpContext.SessionAccount(),id,version) is { } form ? Ok(form) : NotFound();

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> SaveForm(Guid id, SaveFormDraft request) =>
        Ok(await forms.SaveFormAsync(HttpContext.SessionAccount(),id,request));

    [HttpDelete("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Delete(Guid id, [FromQuery]int revision) =>
        Ok(await forms.DeleteAsync(HttpContext.SessionAccount(),id,revision));

    [HttpPost("{id:guid}/publish")]
    public async Task<ActionResult<PublishResult>> PublishForm(Guid id, PublishForm request) =>
        Ok(await forms.PublishFormAsync(HttpContext.SessionAccount(),id,request.Revision));

}
