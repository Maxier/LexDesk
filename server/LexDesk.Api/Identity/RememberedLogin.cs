using System.Security.Cryptography;
using System.Text.Json;
using LexDesk.Entities.Identity;
using Microsoft.AspNetCore.DataProtection;

namespace LexDesk.Api.Identity;

// This ticket can only be exchanged at login. Each sign-in still gets its own session.
public sealed class RememberedLogin(IDataProtectionProvider protection, IAccountService accounts, IWebHostEnvironment environment)
{
    private const string CookieName = "LexDesk.RememberedLogin";
    private sealed record Ticket(Guid UserId, Guid Stamp, Guid Id);
    private readonly ITimeLimitedDataProtector protector = protection
        .CreateProtector("LexDesk.RememberedLogin.v1").ToTimeLimitedDataProtector();

    private CookieOptions Options(HttpContext context) => new()
    {
        Path = "/api/auth/login",
        HttpOnly = true,
        SameSite = SameSiteMode.Strict,
        Secure = !environment.IsDevelopment() || context.Request.IsHttps
    };

    private Ticket? Read(HttpContext context, out DateTimeOffset expiresAt)
    {
        expiresAt = default;
        if (!context.Request.Cookies.TryGetValue(CookieName, out var cookie)) return null;
        try
        {
            return JsonSerializer.Deserialize<Ticket>(protector.Unprotect(cookie, out expiresAt));
        }
        catch (CryptographicException) { return null; }
    }

    public async Task<Account?> ResolveAsync(HttpContext context)
    {
        var ticket = Read(context, out _);
        return ticket is null ? null : await accounts.FindActiveAsync(ticket.UserId, ticket.Stamp, ticket.Id);
    }

    public async Task ReplaceAsync(HttpContext context, Account? account)
    {
        var prior = Read(context, out var expiresAt);
        if (prior is not null)
        {
            var owner = await accounts.FindActiveAsync(prior.UserId, prior.Stamp, prior.Id);
            if (owner is not null) await accounts.RevokeSessionAsync(owner, prior.Id, expiresAt);
        }

        var options = Options(context);
        if (account is null)
        {
            if (context.Request.Cookies.ContainsKey(CookieName)) context.Response.Cookies.Delete(CookieName, options);
            return;
        }

        var ticket = new Ticket(account.Id, account.SecurityStamp, Guid.NewGuid());
        var expires = DateTimeOffset.UtcNow.AddDays(30);
        options.Expires = expires;
        context.Response.Cookies.Append(CookieName, protector.Protect(JsonSerializer.Serialize(ticket), expires), options);
    }
}
