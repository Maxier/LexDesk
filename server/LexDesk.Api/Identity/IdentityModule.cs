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
                    var account = await accounts.FindActiveAsync(id, stamp);
                    if (account is not null)
                    {
                        context.HttpContext.Items[typeof(Account)] = account;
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
            o.AddPolicy("login", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "local",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 15, Window = TimeSpan.FromMinutes(1) }));
        });
    }

    internal static Account SessionAccount(this HttpContext context) => (Account)context.Items[typeof(Account)]!;
}
