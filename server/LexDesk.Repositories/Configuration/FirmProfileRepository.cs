using System.Text.Json;
using LexDesk.Contracts.Configuration;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

// Uses the same scoped connection as ConfigurationAccess and the configuration audit.
internal sealed class FirmProfileRepository(ISqlSugarClient db) : IFirmProfileRepository
{
    public async Task<Dictionary<string,string>> SnapshotAsync(Guid firm)
    {
        var json = await db.Ado.SqlQuerySingleAsync<string>("""
            SELECT (profile || jsonb_build_object('name',name) ||
                coalesce((SELECT jsonb_object_agg(template,filename) FROM oa_letter_template WHERE firm_id=@firm),'{}'))::text
            FROM law_firm WHERE id=@firm
            """, new { firm });
        return JsonSerializer.Deserialize<Dictionary<string,string>>(json)!;
    }

    public async Task<bool> SaveAsync(Guid firm, int revision, string name, Dictionary<string,string> profile,
        IReadOnlyList<FirmTemplate> files, string[] reset)
    {
        var count = await db.Ado.ExecuteCommandAsync("""
            UPDATE law_firm SET name=@name,profile=CAST(@json AS jsonb),profile_version=profile_version+1
            WHERE id=@firm AND profile_version=@revision
            """, new { firm, name, json = JsonSerializer.Serialize(profile), revision });
        if (count != 1) return false;
        foreach (var key in reset)
            await db.Ado.ExecuteCommandAsync("DELETE FROM oa_letter_template WHERE firm_id=@firm AND template=@key",new { firm,key });
        foreach (var file in files)
            await db.Ado.ExecuteCommandAsync("""
                INSERT INTO oa_letter_template(firm_id,template,filename,content) VALUES(@firm,@key,@filename,@content)
                ON CONFLICT(firm_id,template) DO UPDATE SET filename=excluded.filename,content=excluded.content
                """,new { firm, key=file.Key, filename=file.Filename, content=file.Content });
        return true;
    }

    public async Task<FirmTemplate?> DownloadAsync(Guid firm, string key)
    {
        var file = await db.Ado.SqlQuerySingleAsync<TemplateFile>(
            "SELECT filename,content FROM oa_letter_template WHERE firm_id=@firm AND template=@key", new { firm,key });
        return file?.Content is null ? null : new(key,file.Filename,file.Content);
    }

    private sealed class TemplateFile
    {
        public string Filename { get; set; } = "";
        public byte[]? Content { get; set; }
    }
}
