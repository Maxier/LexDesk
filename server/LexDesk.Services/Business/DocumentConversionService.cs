using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Business;

public sealed class DocumentConversionService(HttpClient client, IConversionRepository repository, IWorkspaceService workspace) : IDocumentConversionService
{
    private Task RequirePage(Account actor, CancellationToken ct) =>
        workspace.QueryAsync(actor, "work", new() { ["page"] = "tools" }, ct);

    public async Task<DocumentConversion> ConvertAsync(Account actor, string name, Stream stream, long length, CancellationToken ct)
    {
        await RequirePage(actor, ct);
        name = Path.GetFileName(name.Replace('\\', '/'));
        var ext = Path.GetExtension(name).ToLowerInvariant();
        if (ext is not (".docx" or ".xlsx" or ".pdf") || name.Length > 240 || name.Any(char.IsControl))
            throw new ApplicationFault(FaultKind.InvalidInput, "请选择 DOCX、XLSX 或 PDF 文件");
        if (length is < 1 or > 10 * 1024 * 1024)
            throw new ApplicationFault(FaultKind.InvalidInput, "文件大小须在 10 MB 以内");
        var result = Path.ChangeExtension(name, ext == ".pdf" ? ".docx" : ".pdf");
        byte[]? bytes = null;
        string? error = null;
        try
        {
            using var slot = await ConversionSlot.EnterAsync(ct);
            using var content = new StreamContent(stream);
            content.Headers.ContentLength = length;
            using var response = await client.PostAsync("convert/" + ext[1..], content, ct);
            if (response.IsSuccessStatusCode) bytes = await response.Content.ReadAsByteArrayAsync(ct);
            else if ((int)response.StatusCode == 422) error = await response.Content.ReadAsStringAsync(ct);
            else error = "转换服务暂不可用或正忙，请稍后重试";
        }
        catch (HttpRequestException) { error = "无法连接文件转换服务"; }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { error = "文件转换超时"; }
        return await repository.SaveAsync(actor.FirmId, actor.Id, name, result, bytes, error, ct);
    }

    public async Task<IReadOnlyList<DocumentConversion>> HistoryAsync(Account actor, int offset, CancellationToken ct)
    {
        await RequirePage(actor, ct);
        if (offset < 0) throw new ApplicationFault(FaultKind.InvalidInput, "页码无效");
        return await repository.HistoryAsync(actor.FirmId, actor.Id, offset, ct);
    }

    public async Task<StoredFile> DownloadAsync(Account actor, Guid id, CancellationToken ct)
    {
        await RequirePage(actor, ct);
        return await repository.DownloadAsync(actor.FirmId, actor.Id, id, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "转换文件不存在");
    }
}
