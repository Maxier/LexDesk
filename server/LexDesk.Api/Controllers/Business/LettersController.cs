using Microsoft.AspNetCore.Mvc;
using LexDesk.Contracts.Business;
using LexDesk.Api.Identity;

namespace LexDesk.Api.Controllers.Business;

[Route("api/oa/letters")]
public sealed class LettersController(IWorkspaceService workspace, ISealService seals) : BusinessModuleController(workspace, "letters")
{
    public sealed record OpinionSeal(int Revision, bool Selected);
    public sealed record PreviewOpinion(string Source, int Page, string? Record);

    [HttpPut("seal-library/{id:guid}/opinion")]
    public async Task<IActionResult> OpinionDefault(Guid id, OpinionSeal request, CancellationToken ct)
    {
        await seals.SetOpinionSealAsync(HttpContext.SessionAccount(),id,request.Revision,request.Selected,ct);
        return NoContent();
    }

    [HttpPost("opinions/preview")]
    public Task<OpinionPreview> OpinionPage(PreviewOpinion request, CancellationToken ct) =>
        seals.PreviewOpinionAsync(HttpContext.SessionAccount(),request.Source,request.Page,request.Record,ct);

    [HttpGet("seals/{id}/preview")]
    public async Task<IActionResult> Preview(string id, [FromQuery]int page, CancellationToken ct)
    {
        var preview = await seals.PreviewAsync(HttpContext.SessionAccount(),id,page,ct);
        Response.Headers["X-Page-Count"] = preview.Pages.ToString();
        return File(preview.Image,"image/png");
    }

    public sealed record StampRequest(Guid SealId, int Revision, SealPosition Position);

    [HttpPost("seals/{id}/stamp")]
    public async Task<IActionResult> Stamp(string id, StampRequest request, CancellationToken ct) =>
        Ok(new { key = await seals.ApplyAsync(HttpContext.SessionAccount(), id, request.Position, request.SealId, request.Revision, ct) });

    [HttpGet("seal-library")]
    public Task<IReadOnlyList<SealEntry>> Library([FromQuery]string? record, CancellationToken ct) =>
        seals.ListAsync(HttpContext.SessionAccount(), record, ct);

    [HttpGet("seal-library/{id:guid}/image")]
    public async Task<IActionResult> Image(Guid id, [FromQuery]int revision, [FromQuery]string? record, CancellationToken ct)
    {
        var image = await seals.ImageAsync(HttpContext.SessionAccount(), id, revision, record, ct);
        return File(image.Contents, image.MediaType);
    }

    [HttpPut("seal-library/{id:guid}"), RequestSizeLimit(2_200_000)]
    public async Task<SealEntry> Save(Guid id, [FromForm]int revision, [FromForm]string name, [FromForm]string category,
        [FromForm]bool enabled, IFormFile? image, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        if (image is not null) await image.CopyToAsync(buffer, ct);
        return await seals.SaveAsync(HttpContext.SessionAccount(), id, revision, name, category, enabled,
            image is null ? null : buffer.ToArray(), ct);
    }

    [HttpDelete("seal-library/{id:guid}")]
    public async Task<IActionResult> DeleteSeal(Guid id, [FromQuery]int revision, CancellationToken ct)
    {
        await seals.DeleteAsync(HttpContext.SessionAccount(),id,revision,ct);
        return NoContent();
    }
}
