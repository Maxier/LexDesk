using System.Collections.Concurrent;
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
    public Task<OperationsHealth> OperationsAsync(CancellationToken ct) => database.OperationsAsync(ct);
    public Task<bool> IsReadyAsync(CancellationToken ct) => database.IsReadyAsync(ct);
}

internal sealed class WorkspaceService(IWorkspaceRepository repository, IWorkspaceCache cache, ISealService seals) : IWorkspaceService
{
    // Keep the effective date and numbering year in sync with PostgreSQL and the approval worker
    // even when the API container runs in UTC.
    private static readonly TimeZoneInfo BusinessZone = TimeZoneInfo.FindSystemTimeZoneById("Asia/Shanghai");
    private static readonly string ProjectionVersion = typeof(WorkspaceService).Module.ModuleVersionId.ToString("N");
    private static readonly ConcurrentDictionary<(Guid Firm, string Source), TaskCompletionSource> OpinionIssues = new();
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Lazy<Jint.Prepared<Acornima.Ast.Script>> Bundle = new(() =>
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("LexDesk.Services.Business.domain.js")!;
        using var reader = new StreamReader(stream);
        return Engine.PrepareScript(reader.ReadToEnd() + """
            ;globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
            function handle(store, directory, actor, operation, payload, module, recordId) {
              const s = Workspace.hydrate(JSON.parse(store), JSON.parse(directory));
              if (operation === 'defaults') return JSON.stringify(s.rows);
              const data = JSON.parse(payload);
              return JSON.stringify(operation === 'seal' ? Workspace.sealOriginal(s,actor,data)
                : operation === 'opinionAccess' ? Workspace.opinionAccess(s,actor)
                : operation === 'sealLibrary' ? Workspace.sealLibraryAccess(s,actor,data)
                : operation === 'scope' ? Workspace.ledgerScope(s,actor,module,data)
                : operation === 'view' ? Workspace.view(s,actor,data)
                : operation === 'query' ? Workspace.query(s,actor,module,data.filters,data.delivered,data.configAudit)
                : Workspace.execute(s,actor,module,data,recordId));
            }
            """);
    });

    // An untouched firm sees these same built-in rows in the workspace before its first business write.
    internal static readonly Lazy<JsonElement> DefaultRows = new(() => JsonSerializer.Deserialize<JsonElement>(
        Run(new WorkspaceSnapshot("", new JsonObject { ["rows"] = new JsonArray() },
            """{"teams":[],"members":[]}""", "[]"), Guid.Empty, "defaults", "{}")));

    internal static string Run(WorkspaceSnapshot snapshot, Guid user, string op, string payload, string module = "") =>
        Run(snapshot.Store.ToJsonString(), snapshot.Directory, user, op, payload, module);

    private static string Run(string store, string directory, Guid user, string op, string payload, string module)
    {
        try
        {
            var engine = new Engine(options =>
            {
                options.TimeZone = BusinessZone;
                options.TimeoutInterval(TimeSpan.FromSeconds(12)).LimitMemory(128_000_000).LimitRecursion(128);
            });
            engine.Execute(Bundle.Value);
            return engine.Invoke("handle", store, directory, user.ToString(),
                op, payload, module, Guid.NewGuid().ToString()).AsString();
        }
        catch (JavaScriptException e)
        {
            var message = e.Error.ToString().Replace("Error: ", "");
            var forbidden = message.Contains("权限") || message.Contains("无权") || message.Contains("授权范围");
            throw new ApplicationFault(forbidden ? FaultKind.Forbidden : FaultKind.InvalidInput, message);
        }
    }

    // Cache only the projection for these exact inputs. Commands always read current
    // rows in the transaction and never depend on a cache key or a client's snapshot.
    private async Task<JsonElement> ProjectAsync(WorkspaceSnapshot snapshot, Account actor, string op, string payload, string module = "")
    {
        var store = snapshot.Store.ToJsonString();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Encoding.UTF8.GetBytes(store));
        hash.AppendData(Encoding.UTF8.GetBytes(snapshot.Directory));
        hash.AppendData(Encoding.UTF8.GetBytes(payload));
        var key = $"lexdesk:oa:projection:{ProjectionVersion}:{actor.FirmId}:{actor.Id}:{op}:{module}:{DateTimeOffset.UtcNow:yyyyMMdd}:{Convert.ToHexString(hash.GetHashAndReset())}";
        var json = await cache.GetAsync(key);
        if (json is null)
        {
            json = Run(store, snapshot.Directory, actor.Id, op, payload, module);
            await cache.SetAsync(key, json);
        }
        return JsonSerializer.Deserialize<JsonElement>(json);
    }

    public async Task<WorkspaceView> ReadAsync(Account actor, CancellationToken ct)
    {
        var snapshot = await repository.ReadAsync(actor.FirmId, ct, actor.Id);
        return new(snapshot.FirmName, await ProjectAsync(snapshot, actor, "view", snapshot.Delivered));
    }

    public async Task<JsonElement> QueryAsync(Account actor, string module, Dictionary<string, string> filters, CancellationToken ct)
    {
        var page=await repository.LedgerPageAsync(actor.FirmId,actor.Id,filters,
            directory => JsonNode.Parse(Run(directory,actor.Id,"scope",JsonSerializer.Serialize(filters["page"]),module))!.AsObject(),ct);
        if (page is not null)
        {
            var sliceFilters=new Dictionary<string,string>(filters) {["current"]="1"};
            var input=JsonSerializer.Serialize(new {filters=sliceFilters,delivered=Array.Empty<string>()});
            var slice=JsonNode.Parse(Run(page.Snapshot,actor.Id,"query",input,module))!.AsObject();
            if (slice["rows"]!.AsArray().Count==page.Count)
            {
                slice["current"]=page.Current;
                slice["total"]=page.Total;
                return JsonSerializer.SerializeToElement(slice);
            }
        }
        var snapshot = await repository.ReadAsync(actor.FirmId, ct, actor.Id);
        var configAudit = module == "settings" && filters.GetValueOrDefault("page") == "audit"
            ? await repository.ConfigurationAuditAsync(actor.FirmId, ct) : null;
        var payload = JsonSerializer.Serialize(new { filters, delivered = JsonSerializer.Deserialize<string[]>(snapshot.Delivered), configAudit });
        return await ProjectAsync(snapshot, actor, "query", payload, module);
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

    public Task<JsonObject> ProgressAsync(Account actor, string instance, CancellationToken ct)
    {
        return repository.ProgressAsync(actor.FirmId, instance, async snapshot =>
        {
            // Keep the same domain policy as the workspace. In particular, a former
            // reviewer may see a historical task whose instanceId has been removed.
            var view = await ProjectAsync(snapshot, actor, "view", snapshot.Delivered);
            return view.GetProperty("rows").EnumerateArray().Where(row =>
                    row.GetProperty("data").TryGetProperty("instanceId", out var id) && id.GetString() == instance)
                .Select(row => row.GetProperty("id").GetString()!).ToArray();
        }, ct);
    }

    public Task<CommandProgress> CommandAsync(Account actor, Guid id, CancellationToken ct) =>
        repository.CommandAsync(actor.FirmId, actor.Id, id, ct);

    public async Task<CommandProgress?> ExecuteAsync(Account actor, string module, CommandRequest request, CancellationToken ct)
    {
        if (request.Command is null || request.RequestId == Guid.Empty)
            throw new ApplicationFault(FaultKind.InvalidInput, "缺少操作或请求编号");
        if (request.Command.Type == "import")
            throw new ApplicationFault(FaultKind.InvalidInput, "请上传 Excel 并通过预览批次提交");
        var payload = JsonSerializer.Serialize(request.Command, Json);
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(module + "\n" + payload)));
        var mutation = new Mutation(request.RequestId, actor.Id, fingerprint, module, request.Command.Action ?? request.Command.Type, Command:request.Command);
        Task<bool> CommitAsync() => repository.ExecuteAsync(actor.FirmId, mutation, snapshot =>
            JsonNode.Parse(Run(snapshot, actor.Id, "execute", payload, module))!.AsObject(), ct);
        bool queued;
        if (request.Command is {Type:"action",Action:"通过",Id:not null} &&
            await repository.OpinionApprovalToIssueAsync(actor.FirmId,actor.Id,request.RequestId,request.Command.Id,ct) is { } pending)
        {
            // Do not render the same final decision once per competing reviewer.
            // Wait without a database connection, then recheck the live task. The
            // repository still enforces the decision and request ID across hosts.
            var key = (actor.FirmId, pending.SourceId);
            var turn = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            while (OpinionIssues.GetOrAdd(key, turn) is var current && current != turn)
                await current.Task.WaitAsync(ct);
            try
            {
                var state = await repository.ReadAsync(actor.FirmId,ct);
                if (state.Store["rows"]!.AsArray().Any(r=>r!["id"]!.ToString()==request.Command.Id &&
                    r["kind"]!.ToString()=="tasks" && r["status"]!.ToString()=="审批中" &&
                    (pending.EngineTask is null || r["data"]?["engineTaskId"]?.ToString()==pending.EngineTask)))
                {
                    // Check the actual decision before rendering. The transaction repeats it after conversion.
                    var result = JsonNode.Parse(Run(state,actor.Id,"execute",payload,module))!;
                    var opinion = result["rows"]!.AsArray().Single(r=>r!["id"]!.ToString()==pending.SourceId && r["kind"]!.ToString()=="opinions")!;
                    if (pending.EngineTask is not null || opinion["status"]!.ToString()=="已签发")
                    {
                        var output = await seals.RenderOpinionAsync(actor,pending.SourceId,
                            opinion["data"]!["materials"]!.ToString(),opinion["data"]!["placement"]!.ToString(),ct);
                        mutation = mutation with { Opinion = output with { EngineTask = pending.EngineTask } };
                    }
                }
                queued = await CommitAsync();
            }
            finally
            {
                OpinionIssues.TryRemove(key, out _);
                turn.SetResult();
            }
        }
        else queued = await CommitAsync();
        if (!queued) return null;
        // Each check borrows a connection only for the query, never during the delay.
        for (int i=0; ; i++)
        {
            var progress=await CommandAsync(actor, request.RequestId, ct);
            if (progress.Status=="failed")
                throw new ApplicationFault(FaultKind.Conflict, progress.Message!);
            if (progress.Status=="completed") return null;
            if (progress.Status=="suspended" || i>=10) return progress;
            await Task.Delay(150,ct);
        }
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
        var attachmentFields = new[] { "materials", "formMaterials", "stampedFile", "invoiceQr" };
        var linked = view.Store.GetProperty("rows").EnumerateArray().Any(row =>
            attachmentFields.Any(field => row.GetProperty("data").TryGetProperty(field, out var materials) &&
            (materials.GetString() ?? "").Split('、').Any(v => v.EndsWith("~" + id, StringComparison.OrdinalIgnoreCase))));
        return await repository.DownloadAsync(actor.FirmId, id, actor.Id, linked, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "附件不存在或未获授权");
    }
}

