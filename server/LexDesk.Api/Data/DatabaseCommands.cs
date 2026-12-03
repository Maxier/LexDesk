using LexDesk.Contracts.Identity;
using LexDesk.Entities.Identity;

namespace LexDesk.Api.Data;

internal static class DatabaseCommands
{
    internal static async Task RunAsync(WebApplication app, string command)
    {
        var database = app.Services.GetRequiredService<IDatabaseMaintenance>();
        if (command == "migrate")
        {
            await database.MigrateAsync();
            return;
        }

        if (!app.Environment.IsDevelopment())
            throw new InvalidOperationException("试用账号只允许在开发环境创建。");

        var admin = Environment.GetEnvironmentVariable("LEXDESK_SEED_A");
        var lawyer = Environment.GetEnvironmentVariable("LEXDESK_SEED_B");
        if (string.IsNullOrEmpty(admin) || string.IsNullOrEmpty(lawyer))
            throw new InvalidOperationException("缺少本地试用账号凭据。");

        var passwords = app.Services.GetRequiredService<IAccountPasswords>();
        await database.SeedDevelopmentAsync(passwords.Hash(new Account(), admin), passwords.Hash(new Account(), lawyer));
    }
}
