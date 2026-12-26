using System.Security.Claims;
using LexDesk.Api.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace LexDesk.Api.Realtime;

// A server-to-browser channel only. No client-supplied group names, user IDs,
// approval records or message contents are accepted or transmitted.
[Authorize]
internal sealed class WorkspaceHub : Hub
{
    internal const string Path = "/api/realtime/workspace";
    private const string Firm = "workspace_firm";
    internal static string Group(Guid firm, Guid user) => $"{firm:N}/{user:N}";

    internal static async Task PrepareAsync(HttpContext context, RequestDelegate next)
    {
        if (context.Request.Path.StartsWithSegments(Path))
        {
            // CORS protections alone do not apply to WebSocket handshakes.
            var origin = context.Request.Headers.Origin;
            if (origin.Count != 0 && (!Uri.TryCreate(origin.ToString(), UriKind.Absolute, out var uri)
                || uri.Scheme is not ("https" or "http")
                || !string.Equals(uri.Authority, context.Request.Host.Value, StringComparison.OrdinalIgnoreCase)))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            context.Response.Headers["X-Accel-Buffering"] = "no";
            // Long polling can outlive the request that validated the cookie.
            // Copy just the firm ID from the active account into the request principal.
            if (context.User.Identity is ClaimsIdentity { IsAuthenticated: true } identity)
                identity.AddClaim(new Claim(Firm, context.SessionAccount().FirmId.ToString()));
        }
        await next(context);
    }

    public override async Task OnConnectedAsync()
    {
        if (!Guid.TryParse(Context.User?.FindFirstValue(Firm), out var firm) ||
            !Guid.TryParse(Context.UserIdentifier, out var user))
        {
            Context.Abort();
            return;
        }
        await Groups.AddToGroupAsync(Context.ConnectionId, Group(firm, user), Context.ConnectionAborted);
        // A release recreates the API. Reconcile on every new connection so
        // browser sleep, restarts and missed notifications cannot leave stale UI.
        await Clients.Caller.SendAsync("ReleaseChanged", Context.ConnectionAborted);
        await Clients.Caller.SendAsync("WorkspaceChanged", Context.ConnectionAborted);
        await base.OnConnectedAsync();
    }
}

internal sealed class WorkspaceNotifier(IHubContext<WorkspaceHub> hub) : IWorkspaceNotifier
{
    public Task ChangedAsync(WorkspaceAudience audience, CancellationToken ct)
    {
        if (audience.UserIds.Length == 0) return Task.CompletedTask;
        var groups = audience.UserIds.Select(user => WorkspaceHub.Group(audience.FirmId, user)).ToArray();
        return hub.Clients.Groups(groups).SendAsync("WorkspaceChanged", ct);
    }
}
