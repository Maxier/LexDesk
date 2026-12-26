using LexDesk.Contracts.Configuration;
using LexDesk.Contracts.Identity;
using LexDesk.Repositories.Configuration;
using LexDesk.Repositories.Data;
using LexDesk.Repositories.Identity;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using SqlSugar;

namespace LexDesk.Repositories;

public static class RepositoryRegistration
{
    public static IServiceCollection AddLexDeskPostgres(this IServiceCollection services, string connectionString, string? redis = null, string? broker = null, string queue = "lexdesk.oa.notifications")
    {
        services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
        services.AddScoped<ISqlSugarClient>(_ => new SqlSugarClient(new ConnectionConfig
        {
            ConnectionString = connectionString,
            DbType = DbType.PostgreSQL,
            InitKeyType = InitKeyType.Attribute,
            IsAutoCloseConnection = true
        }));
        services.AddScoped<IAccountRepository, AccountRepository>();
        services.AddScoped<IConfigurationRepository, ConfigurationRepository>();
        services.AddScoped<IFirmProfileRepository, FirmProfileRepository>();
        services.AddScoped<IRoleRepository, RoleRepository>();
        services.AddScoped<IPersonnelRepository, PersonnelRepository>();
        services.AddScoped<IDirectoryRepository, DirectoryRepository>();
        services.AddScoped<IFormRepository, FormRepository>();
        services.AddScoped<IFlowRepository, FlowRepository>();
        services.AddSingleton<IFileObjectStore, Business.MinioFileStore>();
        services.AddHostedService<Business.AttachmentWorker>();
        services.AddSingleton<IDatabaseMaintenance, DatabaseMaintenance>();
        services.AddScoped<ILedgerImportRepository, Business.LedgerImportRepository>();
        services.AddScoped<IArchiveLoanRepository, Business.ArchiveLoanRepository>();
        services.AddScoped<ISealRepository, Business.SealRepository>();
        services.AddScoped<IConversionRepository, Business.ConversionRepository>();
        services.AddSingleton<Business.WorkspaceRepository>();
        services.AddSingleton<IWorkspaceRepository>(sp => sp.GetRequiredService<Business.WorkspaceRepository>());
        services.AddSingleton<IBusinessOutbox>(sp => sp.GetRequiredService<Business.WorkspaceRepository>());
        services.AddSingleton<IWorkspaceCache>(_ => new Business.WorkspaceCache(redis));
        if (!string.IsNullOrEmpty(broker))
            services.AddHostedService(sp => ActivatorUtilities.CreateInstance<Business.NotificationWorker>(sp,new Uri(broker),queue));
        return services;
    }
}
