using System.Security.Claims;
using LexDesk.Api.Identity;
using LexDesk.Contracts.Identity;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace LexDesk.Api.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController(IAccountService accounts, IAntiforgery antiforgery) : ControllerBase
{
    [HttpGet("csrf")]
    public IActionResult Csrf() => Ok(new { token = antiforgery.GetAndStoreTokens(HttpContext).RequestToken });

    [Authorize]
    [HttpGet("me")]
    public async Task<ActionResult<AccountProfile>> Me() =>
        Ok(await accounts.GetProfileAsync(HttpContext.SessionAccount()));

    [EnableRateLimiting("login")]
    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (string.IsNullOrWhiteSpace(request.Username) || request.Username.Length > 128 ||
            string.IsNullOrEmpty(request.Password) || request.Password.Length > 1024) return BadRequest();

        var account = await accounts.AuthenticateAsync(request.Username, request.Password);
        if (account is null) return Unauthorized();

        var identity = new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, account.Id.ToString()),
            new Claim(IdentityModule.Stamp, account.SecurityStamp.ToString())
        ], IdentityModule.Scheme);
        await HttpContext.SignInAsync(IdentityModule.Scheme, new ClaimsPrincipal(identity));
        return NoContent();
    }

    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        await accounts.RevokeSessionsAsync(HttpContext.SessionAccount());
        await HttpContext.SignOutAsync(IdentityModule.Scheme);
        return NoContent();
    }
}
