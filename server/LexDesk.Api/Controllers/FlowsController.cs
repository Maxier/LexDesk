using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Authorize]
[ServiceFilter(typeof(ConfigurationRequestFilter))]
[Route("api/config/flows")]
public sealed class FlowsController(IFlowService flows) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<FlowCatalog>> List() =>
        Ok(await flows.ListAsync(HttpContext.SessionAccount()));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<FlowDraftView>> ReadDraft(Guid id)
    {
        var draft = await flows.ReadDraftAsync(HttpContext.SessionAccount(), id);
        return draft is null ? NotFound() : Ok(draft);
    }

    [HttpGet("{id:guid}/versions/{version:int}")]
    public async Task<ActionResult<FlowVersionView>> ReadVersion(Guid id, int version)
    {
        var published = await flows.ReadVersionAsync(HttpContext.SessionAccount(), id, version);
        return published is null ? NotFound() : Ok(published);
    }

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> SaveDraft(Guid id, SaveFlowDraft request) =>
        Ok(await flows.SaveDraftAsync(HttpContext.SessionAccount(), id, request));

    [HttpPost("{id:guid}/publish")]
    public async Task<ActionResult<PublishResult>> Publish(Guid id, PublishFlow request) =>
        Ok(await flows.PublishAsync(HttpContext.SessionAccount(), id, request.Revision, request.Activate || request.Intake));

    [HttpPost("preview")]
    public async Task<ActionResult<PreviewResult>> Preview(PreviewFlow request) =>
        Ok(await flows.PreviewAsync(HttpContext.SessionAccount(), request));

    [HttpDelete("{id:guid}")]
    public async Task<ActionResult<RevisionResult>> Delete(Guid id, [FromQuery]int revision) =>
        Ok(await flows.DeleteAsync(HttpContext.SessionAccount(),id,revision));
}
