using System.Security.Claims;
using System.Threading.RateLimiting;
using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;

namespace LexDesk.Api.Identity;

internal static class IdentityModule
{
    internal const string Scheme = CookieAuthenticationDefaults.AuthenticationScheme;
    internal const string Stamp = "security_stamp";

    public static void AddIdentityModule(this WebApplicationBuilder builder)
    {
        var services = builder.Services;
        var secure = builder.Environment.IsDevelopment() ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
        services.AddDataProtection().SetApplicationName("LexDesk." + builder.Environment.EnvironmentName);
        services.Configure<PasswordHasherOptions>(o => o.IterationCount = 210_000);
        services.AddSingleton<IPasswordHasher<Account>, PasswordHasher<Account>>();
        services.AddSingleton<IAccountPasswords, AspNetAccountPasswords>();
        services.AddSingleton<LoginPuzzles>();
        services.AddScoped<RememberedLogin>();
        services.AddAuthentication(Scheme).AddCookie(options =>
        {
            options.Cookie.Name = "LexDesk.Session";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            options.Cookie.SecurePolicy = secure;
            options.ExpireTimeSpan = TimeSpan.FromHours(8);
            options.SlidingExpiration = false;
            options.Events.OnRedirectToLogin = context => { context.Response.StatusCode = 401; return Task.CompletedTask; };
            options.Events.OnRedirectToAccessDenied = context => { context.Response.StatusCode = 403; return Task.CompletedTask; };
            options.Events.OnValidatePrincipal = async context =>
            {
                if (Guid.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id) &&
                    Guid.TryParse(context.Principal.FindFirstValue(Stamp), out var stamp))
                {
                    var accounts = context.HttpContext.RequestServices.GetRequiredService<IAccountService>();
                    if (!Guid.TryParse(context.Principal.FindFirstValue(ClaimTypes.Sid),out var sessionId))
                    {
                        // Previously issued tickets have no session claim. Their encrypted
                        // cookie is stable for the remaining lifetime (no sliding expiry).
                        var ticket=context.Options.CookieManager.GetRequestCookie(context.HttpContext,context.Options.Cookie.Name!);
                        if (string.IsNullOrEmpty(ticket)) { context.RejectPrincipal(); return; }
                        var digest=System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(ticket));
                        sessionId=new Guid(digest.AsSpan(0,16));
                    }
                    var account = await accounts.FindActiveAsync(id, stamp, sessionId);
                    if (account is not null)
                    {
                        context.HttpContext.Items[typeof(Account)] = account;
                        context.HttpContext.Items[ClaimTypes.Sid] = sessionId;
                        return;
                    }
                }
                context.RejectPrincipal();
                await context.HttpContext.SignOutAsync(Scheme);
            };
        });
        services.AddAuthorization();
        services.AddAntiforgery(o =>
        {
            o.HeaderName = "X-CSRF-TOKEN";
            o.Cookie.Name = "LexDesk.Csrf";
            o.Cookie.SecurePolicy = secure;
            o.Cookie.SameSite = SameSiteMode.Strict;
        });
        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = 429;
            o.AddPolicy("login-puzzle", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "local",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy("login", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "local",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 15, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy("password-change", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "local",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 8, Window = TimeSpan.FromMinutes(1) }));
        });
    }

    internal static Account SessionAccount(this HttpContext context) => (Account)context.Items[typeof(Account)]!;
}
