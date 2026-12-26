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
            using var slot = await ConversionSlot.EnterAsync(ct);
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

    public async Task SetOpinionSealAsync(Account actor, Guid id, int revision, bool selected, CancellationToken ct)
    {
        await RequireLibraryAsync(actor,true,ct);
        await library.SetOpinionSealAsync(actor.FirmId,actor.Id,id,revision,selected,ct);
    }

    private async Task<byte[]> ReadSealAsync(SealImage image,CancellationToken ct)
    {
        await using var contents = await files.OpenAsync(image.Key,ct);
        using var buffer = new MemoryStream();
        await contents.CopyToAsync(buffer,ct);
        return buffer.ToArray();
    }

    public async Task<OpinionPreview> PreviewOpinionAsync(Account actor,string source,int page,string? record,CancellationToken ct)
    {
        var snapshot = await repository.ReadAsync(actor.FirmId,ct);
        if (record is null) WorkspaceService.Run(snapshot,actor.Id,"opinionAccess","{}");
        else
        {
            // Reviewers may preview only the original attached to an opinion they can read.
            var view = JsonSerializer.Deserialize<JsonElement>(WorkspaceService.Run(snapshot,actor.Id,"view","[]"));
            if (!view.GetProperty("rows").EnumerateArray().Any(r=>r.GetProperty("kind").GetString()=="opinions" &&
                r.GetProperty("id").GetString()==record && r.GetProperty("data").TryGetProperty("materials",out var key) &&
                key.GetString()==source))
                throw new ApplicationFault(FaultKind.Forbidden,"无权预览该意见书");
        }
        var entry = (await library.ListAsync(actor.FirmId,true,null,ct)).SingleOrDefault(x=>x.OpinionDefault)
            ?? throw new ApplicationFault(FaultKind.InvalidInput,"尚未指定意见书用章，请联系管理员在印章维护中指定一枚启用的印章");
        var seal = await GetImageAsync(actor,entry.Id,entry.Revision,null,ct);
        var result = await Render(actor,source,new(page,0,0,0),await ReadSealAsync(seal,ct),ct,
            "opinion-preview",record is not null);
        using var response = result.Result;
        var pages = int.Parse(response.Headers.GetValues("X-Page-Count").Single());
        double Measure(string header) => double.Parse(response.Headers.GetValues(header).Single(),CultureInfo.InvariantCulture);
        return new(await response.Content.ReadAsByteArrayAsync(ct),page==0 ? pages : page,pages,entry.Id,entry.Name,
            entry.Revision,Measure("X-Seal-Width"),Measure("X-Seal-Height"),response.Headers.GetValues("X-Page-Hash").Single());
    }

    public async Task<OpinionOutput> RenderOpinionAsync(Account actor,string record,string source,string placement,CancellationToken ct)
    {
        var pos = JsonSerializer.Deserialize<OpinionPosition>(placement,JsonSerializerOptions.Web)!;
        var image = await GetImageAsync(actor,pos.SealId,pos.Revision,null,ct);
        if (!image.Entry.Enabled || !image.Entry.OpinionDefault || pos.Source!=source)
            throw new ApplicationFault(FaultKind.Conflict,"原件或意见书用章已改变，请退补后重新定位");
        var result = await Render(actor,source,new(pos.Page,pos.Left,pos.Top,pos.Width),await ReadSealAsync(image,ct),
            ct,"opinion-apply",true,pos.Height,pos.PageHash);
        using var response = result.Result;
        var bytes = await response.Content.ReadAsByteArrayAsync(ct);
        if (!bytes.AsSpan().StartsWith("%PDF-"u8)) throw new ApplicationFault(FaultKind.Unavailable,"未生成有效的盖章 PDF");
        var name = Path.GetFileNameWithoutExtension(result.File.Filename) + "-已盖章.pdf";
        return new(new(Guid.NewGuid(),name,"application/pdf",bytes),new(record,result.File.Id,image),placement);
    }

    private async Task<(AttachmentFile File, HttpResponseMessage Result)> Render(Account actor,string source,SealPosition pos,byte[] image,CancellationToken ct,
        string? opinionMode=null,bool linked=true,double height=0,string? pageHash=null)
    {
        if (!Guid.TryParse(source.Split('~').Last(),out var id) || pos.Page < (opinionMode=="opinion-preview" ? 0 : 1))
            throw new ApplicationFault(FaultKind.InvalidInput,"文书或页码无效");
        using var slot = await ConversionSlot.EnterAsync(ct);
        var file = await repository.DownloadAsync(actor.FirmId,id,actor.Id,linked,ct)
            ?? throw new ApplicationFault(FaultKind.NotFound,"文书原件不存在或未获授权");
        await using var original = file.Contents;
        var ext = Path.GetExtension(file.Filename).ToLowerInvariant().TrimStart('.');
        if (ext is not ("pdf" or "docx") && !(opinionMode!=null && ext=="doc"))
            throw new ApplicationFault(FaultKind.InvalidInput,"请选择受支持的 PDF 或 Word 文书");
        using var payload = new MemoryStream();
        var buffer = new byte[81920];
        int count;
        while ((count = await original.ReadAsync(buffer,ct)) > 0)
        {
            if (payload.Length + count > 128 * 1024 * 1024) throw new ApplicationFault(FaultKind.InvalidInput,"单份盖章文书上限为 128 MB");
            payload.Write(buffer,0,count);
        }
        var size = payload.Length;
        payload.Write(image);
        payload.Position = 0;
        var mode = opinionMode ?? (image.Length==0 ? "preview" : "apply");
        using var request = new HttpRequestMessage(HttpMethod.Post,$"seal/{mode}/{ext}");
        request.Headers.Add("X-Height",height.ToString("R",CultureInfo.InvariantCulture));
        if (pageHash is not null) request.Headers.Add("X-Page-Hash",pageHash);
        request.Content = new StreamContent(payload);
        request.Headers.Add("X-Original-Length",size.ToString(CultureInfo.InvariantCulture));
        request.Headers.Add("X-Page",pos.Page.ToString(CultureInfo.InvariantCulture));
        foreach (var (header,value) in new[] {("Left",pos.Left),("Top",pos.Top),("Width",pos.Width)})
            request.Headers.Add("X-"+header,value.ToString("R",CultureInfo.InvariantCulture));
        var response = await converter.SendAsync(request,ct);
        if (!response.IsSuccessStatusCode)
        {
            using (response)
            {
                if ((int)response.StatusCode >= 500)
                    throw new ApplicationFault(FaultKind.Unavailable,"文书处理服务暂不可用，请稍后重试");
                throw new ApplicationFault(FaultKind.InvalidInput,(int)response.StatusCode == 422 ?
                    await response.Content.ReadAsStringAsync(ct) : "文书预览或盖章失败，请检查文件后重试");
            }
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
        var result = await Render(actor,contract.Materials,pos,await ReadSealAsync(image,ct),ct);
        using var response = result.Result;
        var id = Guid.NewGuid();

        var name = Path.GetFileNameWithoutExtension(result.File.Filename) + "-已盖章.pdf";
        var output = new AttachmentFile(id,name,"application/pdf",await response.Content.ReadAsStreamAsync(ct));
        await repository.UploadAsync(actor.FirmId,actor.Id,output,ct,new(record,result.File.Id,image));
        return name + "~" + id;
    }
}
