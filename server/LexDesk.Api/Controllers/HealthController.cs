using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Route("api/health")]
public sealed class HealthController(IReadinessService database) : ControllerBase
{
    [HttpGet("live")]
    public IActionResult Live() => Ok(new { status = "up" });

    [HttpGet("operations")]
    [Microsoft.AspNetCore.Authorization.Authorize]
    public async Task<IActionResult> Operations(CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await database.OperationsAsync(ct));
    }

    [HttpGet("services")]
    public async Task<IActionResult> Services(CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        var status=await database.OperationsAsync(ct);
        return status.WorkerOnline && status.StorageOnline && status.Suspended==0
            ? Ok(new {status="ready"}) : StatusCode(StatusCodes.Status503ServiceUnavailable);
    }

    [HttpGet("ready")]
    public async Task<IActionResult> Ready(CancellationToken cancellationToken)
    {
        Response.Headers.CacheControl = "no-store";
        var ready = await database.IsReadyAsync(cancellationToken);
        var body = new { database = ready ? "connected" : "unavailable", checkedAt = DateTimeOffset.UtcNow };
        return ready ? Ok(body) : StatusCode(StatusCodes.Status503ServiceUnavailable, body);
    }
}
