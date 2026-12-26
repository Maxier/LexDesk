using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Business;

internal sealed class LedgerImportService(ILedgerImportRepository batches, IWorkspaceRepository repository, IWorkspaceService workspace)
    : ILedgerImportService
{
    private Task<JsonElement> Access(Account actor, CancellationToken ct, bool caseDirectory = false) => workspace.QueryAsync(actor, "settings",
        new() { ["page"] = "imports", ["intent"] = "preview", ["caseDirectory"] = caseDirectory ? "yes" : "no" }, ct);

    public async Task<IReadOnlyList<ImportBatchSummary>> RecentAsync(Account actor, CancellationToken ct)
    {
        await Access(actor, ct);
        return await batches.RecentAsync(actor.FirmId, actor.Id, ct);
    }

    public async Task<StoredFile> SourceAsync(Account actor, Guid id, CancellationToken ct)
    {
        await Access(actor, ct);
        return await batches.SourceAsync(actor.FirmId, actor.Id, id, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "找不到该批次的原始文件");
    }

    public async Task<byte[]> TemplateAsync(Account actor, bool casesOnly, CancellationToken ct)
    {
        await Access(actor, ct);
        return LedgerWorkbook.Template(casesOnly);
    }

    public async Task<ImportBatch> PreviewAsync(Account actor, string filename, Stream workbook, bool casesOnly, CancellationToken ct)
    {
        var scope = await Access(actor, ct, casesOnly);
        string name = Path.GetFileName(filename);
        if (name.Length > 200 || !name.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase) || workbook.Length is 0 or > 5_242_880)
            throw new ApplicationFault(FaultKind.InvalidInput, "请上传 5 MB 以内的 .xlsx 文件");
        using var buffer = new MemoryStream();
        await workbook.CopyToAsync(buffer, ct);
        buffer.Position = 0;
        var occupied = scope.GetProperty("occupied").EnumerateArray().Select(x => x.GetString()!).ToHashSet(StringComparer.Ordinal);
        var cases = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var item in scope.GetProperty("cases").EnumerateArray())
        {
            var id = item.GetProperty("id").GetString()!;
            cases[item.GetProperty("number").GetString()!] = id;
            cases[id] = id;
        }
        var lawyers = casesOnly ? scope.GetProperty("lawyers").Deserialize<Dictionary<string,string>>() : null;
        var teams = casesOnly ? scope.GetProperty("teams").Deserialize<Dictionary<string,string>>() : null;
        var rows = LedgerWorkbook.Read(buffer, occupied, cases, casesOnly, lawyers, teams);
        buffer.Position = 0;
        var hash = Convert.ToHexString(await SHA256.HashDataAsync(buffer, ct));
        return await batches.StageAsync(actor.FirmId, actor.Id, name, hash, buffer.ToArray(), rows, ct);
    }

    public async Task<ImportBatch> GetAsync(Account actor, Guid batch, CancellationToken ct)
    {
        await Access(actor, ct);
        return await Find(actor, batch, ct);
    }

    private async Task<ImportBatch> Find(Account actor, Guid batch, CancellationToken ct) =>
        await batches.FindAsync(actor.FirmId, actor.Id, batch, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "找不到该导入批次");

    public async Task<ImportBatch> ConfirmAsync(Account actor, Guid batch, CancellationToken ct)
    {
        var staged = await GetAsync(actor, batch, ct);
        if (staged.CommittedAt.HasValue) return staged;
        if (staged.Rows.Any(r => r.Error != ""))
            throw new ApplicationFault(FaultKind.InvalidInput, "请修正标红的行后重新上传，当前批次未入账");
        var lines = staged.Rows.Select(r => new Dictionary<string,string>(r.CaseFields ?? [])
        {
            ["excelRow"] = r.RowNo.ToString(), ["type"] = r.EntryType,
            ["oldNo"] = r.OriginalNo, ["title"] = r.Title, ["amount"] = r.Amount,
            ["expected"] = r.Expected, ["caseId"] = r.CaseId ?? "", ["note"] = r.Note,
            ["mapping"] = $"{staged.FileName} · 第 {r.RowNo} 行"
        });
        var payload = JsonSerializer.Serialize(new { type = "import", lines });
        var mutation = new Mutation(batch, actor.Id, "xlsx:" + batch, "settings", "Excel 台账导入", ImportBatchId: batch);
        await repository.ExecuteAsync(actor.FirmId, mutation, snapshot =>
            JsonNode.Parse(WorkspaceService.Run(snapshot, actor.Id, "execute", payload, "settings"))!.AsObject(), ct);
        return await Find(actor, batch, ct);
    }
}
