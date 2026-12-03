using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jint;
using Jint.Runtime;
using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Business;

internal sealed class ReadinessService(IDatabaseMaintenance database) : IReadinessService
{
    public Task<bool> IsReadyAsync(CancellationToken ct) => database.IsReadyAsync(ct);
}

internal sealed class WorkspaceService(IWorkspaceRepository repository, IWorkspaceCache cache) : IWorkspaceService
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Lazy<Jint.Prepared<Acornima.Ast.Script>> Bundle = new(() =>
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("LexDesk.Services.Business.domain.js")!;
        using var reader = new StreamReader(stream);
        return Engine.PrepareScript(reader.ReadToEnd() + """
            ;globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
            function handle(store, directory, actor, operation, payload, module, recordId) {
              const s = Workspace.hydrate(JSON.parse(store), JSON.parse(directory));
              const data = JSON.parse(payload);
              return JSON.stringify(operation === 'seal' ? Workspace.sealOriginal(s,actor,data)
                : operation === 'sealLibrary' ? Workspace.sealLibraryAccess(s,actor,data)
                : operation === 'view' ? Workspace.view(s,actor,data)
                : operation === 'query' ? Workspace.query(s,actor,module,data.filters,data.delivered,data.configAudit)
                : Workspace.execute(s,actor,module,data,recordId));
            }
            """);
    });

    internal static string Run(WorkspaceSnapshot snapshot, Guid user, string op, string payload, string module = "")
    {
        try
        {
            var engine = new Engine(options => options.TimeoutInterval(TimeSpan.FromSeconds(12))
                .LimitMemory(128_000_000).LimitRecursion(128));
            engine.Execute(Bundle.Value);
            return engine.Invoke("handle", snapshot.Store.ToJsonString(), snapshot.Directory, user.ToString(),
                op, payload, module, Guid.NewGuid().ToString()).AsString();
        }
        catch (JavaScriptException e)
        {
            var message = e.Error.ToString().Replace("Error: ", "");
            var forbidden = message.Contains("权限") || message.Contains("无权") || message.Contains("授权范围");
            throw new ApplicationFault(forbidden ? FaultKind.Forbidden : FaultKind.InvalidInput, message);
        }
    }

    public async Task<WorkspaceView> ReadAsync(Account actor, CancellationToken ct)
    {
        var header = await repository.HeaderAsync(actor.FirmId, ct);
        string Key(string revision) => $"lexdesk:oa:v3:{actor.FirmId}:{actor.Id}:{revision}:{DateTimeOffset.UtcNow:yyyyMMdd}";
        var json = await cache.GetAsync(Key(header.Revision));
        if (json is null)
        {
            var snapshot = await repository.ReadAsync(actor.FirmId, ct);
            header = new(snapshot.Revision, snapshot.FirmName);
            json = Run(snapshot, actor.Id, "view", snapshot.Delivered);
            await cache.SetAsync(Key(header.Revision), json);
        }
        return new(header.Revision, header.FirmName, JsonSerializer.Deserialize<JsonElement>(json));
    }

    public async Task<JsonElement> QueryAsync(Account actor, string module, Dictionary<string, string> filters, CancellationToken ct)
    {
        var header = await repository.HeaderAsync(actor.FirmId, ct);
        var suffix = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(module + JsonSerializer.Serialize(filters))));
        string Key(string rev) => $"lexdesk:oa:query:v3:{actor.FirmId}:{actor.Id}:{rev}:{DateTimeOffset.UtcNow:yyyyMMdd}:{suffix}";
        var result = await cache.GetAsync(Key(header.Revision));
        if (result is null)
        {
            var snapshot = await repository.ReadAsync(actor.FirmId, ct);
            var configAudit = module == "settings" && filters.GetValueOrDefault("page") == "audit"
                ? await repository.ConfigurationAuditAsync(actor.FirmId, ct) : null;
            var payload = JsonSerializer.Serialize(new { filters, delivered = JsonSerializer.Deserialize<string[]>(snapshot.Delivered), configAudit });
            result = Run(snapshot, actor.Id, "query", payload, module);
            await cache.SetAsync(Key(snapshot.Revision), result);
        }
        return JsonSerializer.Deserialize<JsonElement>(result);
    }

    public async Task<StoredFile> ExportAsync(Account actor, string module, Dictionary<string,string> filters, CancellationToken ct)
    {
        filters["intent"] = "export";
        var table = await QueryAsync(actor,module,filters,ct);
        var title = table.GetProperty("title").GetString()!;
        using var workbook = new ClosedXML.Excel.XLWorkbook();
        var sheet = workbook.AddWorksheet(title);
        int column = 1;
        foreach (var item in table.GetProperty("headers").EnumerateArray())
            sheet.Cell(1,column++).Value = item.GetString();
        int row = 1;
        foreach (var line in table.GetProperty("rows").EnumerateArray())
        {
            ct.ThrowIfCancellationRequested();
            row++;
            int cell = 1;
            foreach (var value in line.EnumerateArray())
            {
                var target = sheet.Cell(row,cell++);
                if (value.ValueKind == JsonValueKind.Number) target.Value = value.GetDouble();
                else target.Value = value.GetString(); // Explicit text, including strings beginning with '='.
            }
        }
        sheet.Range(1,1,1,column-1).Style.Font.Bold = true;
        sheet.Columns(1,column-1).Width = 24;
        sheet.SheetView.FreezeRows(1);
        using var output = new MemoryStream();
        workbook.SaveAs(output);
        return new(Guid.Empty,title + ".xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",output.ToArray());
    }

    public Task<SubmissionPlan?> PreviewAsync(Account actor, string module, BusinessCommand command, CancellationToken ct)
    {
        var payload = JsonSerializer.Serialize(command, Json);
        return repository.PreviewAsync(actor.FirmId, snapshot =>
            JsonNode.Parse(Run(snapshot, actor.Id, "execute", payload, module))!.AsObject(), ct);
    }

    public async Task<JsonObject> ProgressAsync(Account actor, string instance, CancellationToken ct)
    {
        var view = await ReadAsync(actor, ct);
        var visibleRecords = view.Store.GetProperty("rows").EnumerateArray().Where(row =>
                row.GetProperty("data").TryGetProperty("instanceId", out var id) && id.GetString() == instance)
            .Select(row => row.GetProperty("id").GetString()!).ToArray();
        if (visibleRecords.Length == 0)
            throw new ApplicationFault(FaultKind.NotFound, "找不到可查看的审批记录");
        return await repository.ProgressAsync(actor.FirmId, instance, visibleRecords, ct);
    }

    public async Task ExecuteAsync(Account actor, string module, CommandRequest request, CancellationToken ct)
    {
        if (request.Command is null || request.RequestId == Guid.Empty || string.IsNullOrEmpty(request.Revision))
            throw new ApplicationFault(FaultKind.InvalidInput, "缺少操作或数据版本");
        if (request.Command.Type == "import")
            throw new ApplicationFault(FaultKind.InvalidInput, "请上传 Excel 并通过预览批次提交");
        var payload = JsonSerializer.Serialize(request.Command, Json);
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(module + "\n" + payload)));
        var mutation = new Mutation(request.RequestId, actor.Id, fingerprint, module, request.Command.Action ?? request.Command.Type, request.Revision);
        await repository.ExecuteAsync(actor.FirmId, mutation, snapshot =>
            JsonNode.Parse(Run(snapshot, actor.Id, "execute", payload, module))!.AsObject(), ct);
    }

    public async Task<string> UploadAsync(Account actor, string name, string mediaType, Stream contents, long length, CancellationToken ct)
    {
        name = Path.GetFileName(name).Replace('、', '_').Replace('~', '_');
        if (name.Length is 0 or > 200 || length is <= 0 or > 536_870_912 || name.Any(char.IsControl))
            throw new ApplicationFault(FaultKind.InvalidInput, "附件须在 512 MB 以内且有有效文件名");
        var safeType = mediaType is "application/pdf" or "image/jpeg" or "image/png" or "image/webp" ? mediaType : "application/octet-stream";
        var file = new AttachmentFile(Guid.NewGuid(), name, safeType, contents);
        await repository.UploadAsync(actor.FirmId, actor.Id, file, ct);
        return name + "~" + file.Id;
    }

    public async Task<AttachmentFile> DownloadAsync(Account actor, Guid id, CancellationToken ct)
    {
        var view = await ReadAsync(actor, ct);
        var attachmentFields = new[] { "materials", "formMaterials", "stampedFile" };
        var linked = view.Store.GetProperty("rows").EnumerateArray().Any(row =>
            attachmentFields.Any(field => row.GetProperty("data").TryGetProperty(field, out var materials) &&
            (materials.GetString() ?? "").Split('、').Any(v => v.EndsWith("~" + id, StringComparison.OrdinalIgnoreCase))));
        return await repository.DownloadAsync(actor.FirmId, id, actor.Id, linked, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "附件不存在或未获授权");
    }
}

