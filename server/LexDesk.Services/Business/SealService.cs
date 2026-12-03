using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using LexDesk.Common;
using LexDesk.Contracts.Business;
using LexDesk.Entities.Identity;

namespace LexDesk.Services.Business;

public sealed class SealService(HttpClient converter, IWorkspaceRepository repository, IFileObjectStore files, ISealRepository library) : ISealService
{
    private sealed record ApprovedContract(string Materials, string Category)
    {
        public string? RequiredCategory => Category is "" or "签发时选择" ? null : Category;
    }

    private async Task<ApprovedContract> ContractAsync(Account actor, string record, CancellationToken ct)
    {
        var state = await repository.ReadAsync(actor.FirmId, ct);
        return JsonSerializer.Deserialize<ApprovedContract>(WorkspaceService.Run(state, actor.Id, "seal", JsonSerializer.Serialize(record)),
            JsonSerializerOptions.Web)!;
    }

    private async Task RequireLibraryAsync(Account actor, bool write, CancellationToken ct)
    {
        var snapshot = await repository.ReadAsync(actor.FirmId, ct);
        WorkspaceService.Run(snapshot, actor.Id, "sealLibrary", JsonSerializer.Serialize(write));
    }

    public async Task<IReadOnlyList<SealEntry>> ListAsync(Account actor, string? record, CancellationToken ct)
    {
        if (record is not null)
        {
            var contract = await ContractAsync(actor, record, ct);
            return await library.ListAsync(actor.FirmId, true, contract.RequiredCategory, ct);
        }
        await RequireLibraryAsync(actor, false, ct);
        return await library.ListAsync(actor.FirmId, false, null, ct);
    }

    public async Task DeleteAsync(Account actor, Guid id, int revision, CancellationToken ct)
    {
        await RequireLibraryAsync(actor,true,ct);
        await library.DeleteAsync(actor.FirmId,actor.Id,id,revision,ct);
    }

    private async Task<SealImage> GetImageAsync(Account actor, Guid id, int revision, ApprovedContract? contract, CancellationToken ct)
    {
        var image = await library.GetAsync(actor.FirmId, id, ct)
            ?? throw new ApplicationFault(FaultKind.NotFound, "印章不存在");
        if (image.Entry.Revision != revision || (contract is not null && !image.Entry.Enabled))
            throw new ApplicationFault(FaultKind.Conflict, "印章已更新或停用，请重新选择");
        if (contract?.RequiredCategory is string category && category != image.Entry.Category)
            throw new ApplicationFault(FaultKind.Forbidden, "所选印章与申请的印章类别不符");
        return image;
    }

    public async Task<AttachmentFile> ImageAsync(Account actor, Guid id, int revision, string? record, CancellationToken ct)
    {
        ApprovedContract? contract = null;
        if (record is null) await RequireLibraryAsync(actor, false, ct);
        else contract = await ContractAsync(actor, record, ct);
        var image = await GetImageAsync(actor, id, revision, contract, ct);
        return new(id, image.Entry.Name, image.MediaType, await files.OpenAsync(image.Key, ct));
    }

    public async Task<SealEntry> SaveAsync(Account actor, Guid id, int revision, string name, string category, bool enabled, byte[]? image, CancellationToken ct)
    {
        await RequireLibraryAsync(actor, true, ct);
        name = name.Trim();
        if (id == Guid.Empty || revision < 0 || name.Length is < 1 or > 80 || name.Any(char.IsControl) ||
            category is not ("律所公章" or "业务专用章" or "合同专用章" or "财务专用章" or "其他印章"))
            throw new ApplicationFault(FaultKind.InvalidInput, "请填写有效的印章名称和类别");
        if ((revision == 0 && image is null) || image?.Length is 0 or > 2097152)
            throw new ApplicationFault(FaultKind.InvalidInput, "请选择 2 MB 以内的 PNG 或 JPG 印章图片");

        SealUpload? upload = null;
        if (image is not null)
        {
            using var content = new ByteArrayContent(image);
            using var check = await converter.PostAsync("seal/validate-image", content, ct);
            if (!check.IsSuccessStatusCode)
                throw new ApplicationFault((int)check.StatusCode == 422 ? FaultKind.InvalidInput : FaultKind.Unavailable,
                    (int)check.StatusCode == 422 ? await check.Content.ReadAsStringAsync(ct) : "印章校验服务暂不可用");
            var key = $"{actor.FirmId}/seal-library/{Convert.ToHexString(SHA256.HashData(image))}";
            upload = new(key, await check.Content.ReadAsStringAsync(ct), image);
        }
        return await library.SaveAsync(actor.FirmId, actor.Id, id, revision, name, category, enabled, upload, ct);
    }

    private async Task<(AttachmentFile File, HttpResponseMessage Result)> Render(Account actor,string source,SealPosition pos,byte[] image,CancellationToken ct)
    {
        if (!Guid.TryParse(source.Split('~').Last(),out var id) || pos.Page < 1)
            throw new ApplicationFault(FaultKind.InvalidInput,"合同或页码无效");
        var file = await repository.DownloadAsync(actor.FirmId,id,actor.Id,true,ct)
            ?? throw new ApplicationFault(FaultKind.NotFound,"合同原件不存在");
        await using var original = file.Contents;
        var ext = Path.GetExtension(file.Filename).ToLowerInvariant().TrimStart('.');
        if (ext is not ("pdf" or "docx")) throw new ApplicationFault(FaultKind.InvalidInput,"请选择 PDF 或 DOCX 合同");
        using var payload = new MemoryStream();
        var buffer = new byte[81920];
        int count;
        while ((count = await original.ReadAsync(buffer,ct)) > 0)
        {
            if (payload.Length + count > 128 * 1024 * 1024) throw new ApplicationFault(FaultKind.InvalidInput,"单份盖章合同上限为 128 MB");
            payload.Write(buffer,0,count);
        }
        var size = payload.Length;
        payload.Write(image);
        payload.Position = 0;
        using var request = new HttpRequestMessage(HttpMethod.Post,$"seal/{(image.Length==0 ? "preview" : "apply")}/{ext}");
        request.Content = new StreamContent(payload);
        request.Headers.Add("X-Original-Length",size.ToString(CultureInfo.InvariantCulture));
        request.Headers.Add("X-Page",pos.Page.ToString(CultureInfo.InvariantCulture));
        foreach (var (header,value) in new[] {("Left",pos.Left),("Top",pos.Top),("Width",pos.Width)})
            request.Headers.Add("X-"+header,value.ToString("R",CultureInfo.InvariantCulture));
        var response = await converter.SendAsync(request,ct);
        if (!response.IsSuccessStatusCode)
        {
            using (response) throw new ApplicationFault(FaultKind.InvalidInput,(int)response.StatusCode == 422 ?
                await response.Content.ReadAsStringAsync(ct) : "合同预览或盖章失败，请检查文件后重试");
        }
        return (file,response);
    }
    public async Task<SealPreview> PreviewAsync(Account actor,string record,int page,CancellationToken ct)
    {
        var contract = await ContractAsync(actor, record, ct);
        var result = await Render(actor,contract.Materials,new(page,0,0,0),[],ct);
        using var response = result.Result;
        return new(await response.Content.ReadAsByteArrayAsync(ct),int.Parse(response.Headers.GetValues("X-Page-Count").Single()));
    }
    public async Task<string> ApplyAsync(Account actor,string record,SealPosition pos,Guid sealId,int revision,CancellationToken ct)
    {
        var contract = await ContractAsync(actor, record, ct);
        var image = await GetImageAsync(actor, sealId, revision, contract, ct);
        await using var contents = await files.OpenAsync(image.Key, ct);
        using var buffer = new MemoryStream();
        await contents.CopyToAsync(buffer, ct);
        var result = await Render(actor,contract.Materials,pos,buffer.ToArray(),ct);
        using var response = result.Result;
        var id = Guid.NewGuid();

        var name = Path.GetFileNameWithoutExtension(result.File.Filename) + "-已盖章.pdf";
        var output = new AttachmentFile(id,name,"application/pdf",await response.Content.ReadAsStreamAsync(ct));
        await repository.UploadAsync(actor.FirmId,actor.Id,output,ct,new(record,result.File.Id,image));
        return name + "~" + id;
    }
}
