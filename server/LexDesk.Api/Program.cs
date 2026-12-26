using LexDesk.Api.Data;
using LexDesk.Api.Filters;
using LexDesk.Api.Identity;
using LexDesk.Api.Realtime;
using LexDesk.Repositories;
using LexDesk.Services;
using Microsoft.AspNetCore.Mvc;

var builder = WebApplication.CreateBuilder(args);
if (builder.Environment.IsDevelopment() && args is not (["migrate"] or ["seed-dev"]))
{
    // PC and mobile share one development API, including when a phone connects over the LAN.
    var urls = (builder.Configuration["urls"] ?? "http://127.0.0.1:5177")
        .Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
    if (urls.Length == 0 || urls.Any(url => !Uri.TryCreate(url, UriKind.Absolute, out var uri)
        || uri.Scheme != Uri.UriSchemeHttp || uri.Port != 5177))
        throw new InvalidOperationException("本机开发环境的 LexDesk API 仅使用 HTTP 5177 端口。");
    builder.WebHost.UseUrls(urls);
}
var connectionString = builder.Configuration.GetConnectionString("LexDesk")
    ?? throw new InvalidOperationException("请配置 ConnectionStrings__LexDesk。");
builder.Services.AddLexDeskPostgres(connectionString, builder.Configuration.GetConnectionString("Redis"),
    builder.Configuration.GetConnectionString("RabbitMQ"), builder.Configuration["Messaging:Queue"] ?? "lexdesk.oa.notifications");
builder.Services.AddHttpClient("form-designer", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Forms:Url"] ?? "http://127.0.0.1:15178/");
    client.Timeout = TimeSpan.FromSeconds(8);
    client.DefaultRequestHeaders.Authorization = new("Bearer", builder.Configuration["Forms:Token"]);
});
builder.Services.AddLexDeskServices();
builder.Services.AddHttpClient<LexDesk.Services.Abstractions.IDocumentConversionService, LexDesk.Services.Business.DocumentConversionService>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Conversion:Url"] ?? "http://127.0.0.1:15179/");
    client.Timeout = TimeSpan.FromSeconds(110);
    client.MaxResponseContentBufferSize = 24 * 1024 * 1024;
});
builder.Services.AddHttpClient<LexDesk.Services.Abstractions.ISealService, LexDesk.Services.Business.SealService>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Conversion:Url"] ?? "http://127.0.0.1:15179/");
    client.Timeout = TimeSpan.FromSeconds(115);
    client.MaxResponseContentBufferSize = 160 * 1024 * 1024;
});
builder.AddIdentityModule();
builder.Services.AddSignalR();
builder.Services.AddSingleton<IWorkspaceNotifier, WorkspaceNotifier>();
builder.Services.AddHttpClient("schedule-push", client => client.Timeout = TimeSpan.FromSeconds(10)).RemoveAllLoggers();
builder.Services.AddSingleton<LexDesk.Api.Mobile.SchedulePush>();
builder.Services.AddHostedService<LexDesk.Api.Mobile.ScheduleReminderWorker>();
builder.Services.AddScoped<ConfigurationRequestFilter>();
builder.Services.AddControllers(options => options.SuppressImplicitRequiredAttributeForNonNullableReferenceTypes = true)
    .ConfigureApiBehaviorOptions(options =>
    {
        options.SuppressMapClientErrors = true;
        options.InvalidModelStateResponseFactory = _ => new BadRequestResult();
    });

var app = builder.Build();
if (args is ["migrate"] or ["seed-dev"])
{
    try { await DatabaseCommands.RunAsync(app, args[0]); }
    finally { await app.DisposeAsync(); }
    return;
}
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.Use(WorkspaceHub.PrepareAsync);
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api/auth"))
        context.Response.Headers.CacheControl = "no-store";
    await next();
});
app.MapControllers();
app.MapHub<WorkspaceHub>(WorkspaceHub.Path, options =>
{
    options.CloseOnAuthenticationExpiration = true;
    options.LongPolling.PollTimeout = TimeSpan.FromSeconds(45);
});
app.Run();
