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
public sealed class AuthController(IAccountService accounts, IAntiforgery antiforgery, LoginPuzzles puzzles,
    RememberedLogin remembered) : ControllerBase
{
    [HttpGet("csrf")]
    public IActionResult Csrf() => Ok(new { token = antiforgery.GetAndStoreTokens(HttpContext).RequestToken });

    [Authorize]
    [HttpGet("me")]
    public async Task<ActionResult<AccountProfile>> Me() =>
        Ok(await accounts.GetProfileAsync(HttpContext.SessionAccount()));

    [Authorize, HttpPost("me")]
    public async Task<IActionResult> UpdateMe(PersonalDetails request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        var name = request.DisplayName?.Trim();
        var phone = request.Phone?.Trim() ?? "";
        if (string.IsNullOrEmpty(name) || name.Length > 80 || phone.Length > 48)
            return BadRequest(new { message = "姓名须为 1 至 80 字，办公电话最多 48 字。" });
        return await accounts.UpdateDetailsAsync(HttpContext.SessionAccount(), name, phone, request.Revision)
            ? NoContent() : Conflict(new { message = "资料已更新，请刷新后重新编辑。" });
    }

    [Authorize, HttpPost("appearance")]
    public async Task<IActionResult> Appearance(AppearanceRequest request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (request.Mode is not ("horizon" or "white" or "light" or "mist" or "cockpit" or "dark" or "system"))
            return BadRequest(new { message = "请选择有效主题" });
        var account = HttpContext.SessionAccount();
        if (account.Id != request.AccountId) return Conflict();
        await accounts.SaveAppearanceAsync(account, request.Mode, request.Initial);
        return NoContent();
    }

    [EnableRateLimiting("login-puzzle")]
    [HttpPost("puzzle")]
    public async Task<IActionResult> Puzzle(PuzzleRequest request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext) ||
            string.IsNullOrWhiteSpace(request.Username) || request.Username.Length > 128) return BadRequest();
        return Ok(puzzles.Create(request.Username));
    }

    [EnableRateLimiting("login-puzzle")]
    [HttpPost("puzzle/verify")]
    public async Task<IActionResult> VerifyPuzzle(VerifyPuzzleRequest request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext) ||
            string.IsNullOrWhiteSpace(request.Username) || request.Username.Length > 128) return BadRequest();
        var ticket = puzzles.Verify(request.Username, new PuzzleAnswer(request.ChallengeId, request.X));
        return ticket is null ? StatusCode(403, new { code = "puzzle_invalid" }) : Ok(new { puzzleTicket = ticket });
    }

    [HttpGet("login/remembered")]
    public async Task<IActionResult> Remembered()
    {
        var account = await remembered.ResolveAsync(HttpContext);
        return Ok(new { username = account?.Username });
    }

    [HttpPost("login/forget")]
    public async Task<IActionResult> Forget()
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        await remembered.ReplaceAsync(HttpContext, null);
        return NoContent();
    }

    [EnableRateLimiting("login")]
    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (string.IsNullOrWhiteSpace(request.Username) || request.Username.Length > 128) return BadRequest();
        if (request.UseRememberedPassword)
        {
            if (request.RememberPassword != true || !string.IsNullOrEmpty(request.Password)) return BadRequest();
        }
        else if (string.IsNullOrEmpty(request.Password) || request.Password.Length > 1024) return BadRequest();

        var check = puzzles.BeginAttempt(request.Username, request.Puzzle, request.PuzzleTicket);
        if (!check.Allowed)
            return StatusCode(403, new { code = request.Puzzle is null && request.PuzzleTicket is null ? "puzzle_required" : "puzzle_invalid" });
        var account = request.UseRememberedPassword
            ? await remembered.ResolveAsync(HttpContext)
            : await accounts.AuthenticateAsync(request.Username, request.Password!);
        if (request.UseRememberedPassword && account?.Username != request.Username.Trim().ToLowerInvariant())
            return Unauthorized(new { code = "remembered_expired", puzzleRequired = check.RequireNext });
        if (account is null) return Unauthorized(new { puzzleRequired = check.RequireNext });
        puzzles.ClearAttempts(request.Username);

        // Only a verified password may start a new 30-day period. Older clients omit this option.
        if (!request.UseRememberedPassword && request.RememberPassword is bool save)
            await remembered.ReplaceAsync(HttpContext, save ? account : null);

        var identity = new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, account.Id.ToString()),
            new Claim(ClaimTypes.Sid, Guid.NewGuid().ToString()),
            new Claim(IdentityModule.Stamp, account.SecurityStamp.ToString())
        ], IdentityModule.Scheme);
        await HttpContext.SignInAsync(IdentityModule.Scheme, new ClaimsPrincipal(identity));
        return NoContent();
    }

    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout([FromQuery] bool allDevices = false)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (allDevices) await accounts.RevokeSessionsAsync(HttpContext.SessionAccount());
        else await accounts.RevokeSessionAsync(HttpContext.SessionAccount(),(Guid)HttpContext.Items[ClaimTypes.Sid]!);
        await HttpContext.SignOutAsync(IdentityModule.Scheme);
        return NoContent();
    }

    [Authorize, EnableRateLimiting("password-change"), HttpPost("password")]
    public async Task<IActionResult> ChangePassword(PasswordChange request)
    {
        if (!await antiforgery.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (string.IsNullOrEmpty(request.CurrentPassword) || request.CurrentPassword.Length > 1024 ||
            string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length is < 8 or > 1024 ||
            request.CurrentPassword == request.NewPassword)
            return BadRequest(new { message = "新密码须为 8 至 1024 个字符，并与当前密码不同。" });
        if (!await accounts.ChangePasswordAsync(HttpContext.SessionAccount(), request.CurrentPassword, request.NewPassword))
            return BadRequest(new { message = "当前密码不正确，或账号状态已更新。" });
        await HttpContext.SignOutAsync(IdentityModule.Scheme);
        return NoContent();
    }
}
