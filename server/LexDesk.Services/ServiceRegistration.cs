using LexDesk.Contracts.Configuration;
using LexDesk.Contracts.Identity;
using LexDesk.Services.Configuration;
using LexDesk.Services.Identity;
using Microsoft.Extensions.DependencyInjection;

namespace LexDesk.Services;

public static class ServiceRegistration
{
    public static IServiceCollection AddLexDeskServices(this IServiceCollection services)
    {
        services.AddScoped<ConfigurationAccess>();
        services.AddScoped<IFirmProfileService, FirmProfileService>();
        services.AddScoped<IAccountService, AccountService>();
        services.AddScoped<IRoleService, RoleService>();
        services.AddScoped<IPersonnelService, PersonnelService>();
        services.AddScoped<IDirectoryService, DirectoryService>();
        services.AddScoped<IFormService, FormService>();
        services.AddScoped<IFlowService, FlowService>();
        services.AddScoped<IReadinessService,Business.ReadinessService>();
        services.AddScoped<IWorkspaceService,Business.WorkspaceService>();
        services.AddScoped<ILedgerImportService, Business.LedgerImportService>();
        services.AddScoped<IArchiveLoanService, Business.ArchiveLoanService>();
        return services;
    }
}
