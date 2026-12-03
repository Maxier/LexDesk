using Microsoft.AspNetCore.Mvc;

namespace LexDesk.Api.Controllers;

[ApiController]
[Route("api/health")]
public sealed class HealthController(IReadinessService database) : ControllerBase
{
    [HttpGet("live")]
    public IActionResult Live() => Ok(new { status = "up" });

    [HttpGet("ready")]
    public async Task<IActionResult> Ready(CancellationToken cancellationToken)
    {
        Response.Headers.CacheControl = "no-store";
        var ready = await database.IsReadyAsync(cancellationToken);
        var body = new { database = ready ? "connected" : "unavailable", checkedAt = DateTimeOffset.UtcNow };
        return ready ? Ok(body) : StatusCode(StatusCodes.Status503ServiceUnavailable, body);
    }
}
