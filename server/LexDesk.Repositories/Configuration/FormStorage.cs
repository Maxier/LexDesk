using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;

namespace LexDesk.Repositories.Configuration;

internal sealed class FormRepository(SqlSugar.ISqlSugarClient db, IHttpClientFactory clients) : IFormRepository
{
    private async Task<T?> FormRequestAsync<T>(HttpMethod method,string path,object? body=null) where T : class
    {
        using var request = new HttpRequestMessage(method,path);
        if (body != null) request.Content = JsonContent.Create(body,options:JsonDefaults.Web);
        try
        {
            using var client = clients.CreateClient("form-designer");
            using var response = await client.SendAsync(request);
            if (response.StatusCode == HttpStatusCode.NotFound) return null;
            if (response.StatusCode == HttpStatusCode.Conflict)
                throw new ApplicationFault(FaultKind.Conflict,"表单版本已变更，请刷新。");
            if (response.StatusCode == HttpStatusCode.BadRequest)
            {
                var details = await response.Content.ReadFromJsonAsync<JsonElement>();
                throw new ApplicationFault(FaultKind.InvalidInput,details.GetProperty("message").GetString() ?? "表单无效");
            }
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<T>(JsonDefaults.Web);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new ApplicationFault(FaultKind.Unavailable,"表单设计服务暂时无法连接，请稍后重试。");
        }
    }

    public async Task<List<FormComponent>> ComponentsAsync() =>
        await FormRequestAsync<List<FormComponent>>(HttpMethod.Get,"components")
        ?? throw new ApplicationFault(FaultKind.Unavailable,"无法读取表单组件目录。");

    public async Task<List<FormSummary>> FormsAsync(Guid firmId) =>
        await FormRequestAsync<List<FormSummary>>(HttpMethod.Get,$"firms/{firmId}/forms") ?? [];
    public Task<FormDraft?> FormAsync(Guid firmId,Guid id) =>
        FormRequestAsync<FormDraft>(HttpMethod.Get,$"firms/{firmId}/forms/{id}");
    public Task<FormEdition?> FormVersionAsync(Guid firmId,Guid id,int version) =>
        FormRequestAsync<FormEdition>(HttpMethod.Get,$"firms/{firmId}/forms/{id}/versions/{version}");

    // The OA tenant lock serializes audit commits. A remote commit without its local audit can safely replay.
    private Task<int> RecordedAsync(Guid firmId,Guid id,int revision) => db.Ado.GetIntAsync("""
        SELECT count(*) FROM configuration_audit WHERE firm_id=@firmId AND target_id=@id
          AND action IN ('form.save','form.publish','form.delete') AND revision=@revision
        """,new {firmId,id,revision});

    public async Task<bool> DeleteAsync(Account actor,Guid id,int revision)
    {
        if (await RecordedAsync(actor.FirmId,id,revision+1) != 0) return false;
        var inUse = await db.Ado.GetIntAsync("""
            SELECT CASE WHEN EXISTS (SELECT FROM flow_template WHERE firm_id=@FirmId AND deleted_at IS NULL
              AND graph->>'formId'=@form) OR EXISTS (SELECT FROM wf_current_business_binding b
              JOIN wf_release r ON r.id=b.release_id WHERE b.firm_id=@FirmId AND r.form_id=@id) THEN 1 ELSE 0 END
            """,new {actor.FirmId,id,form=id.ToString()});
        if (inUse != 0) throw new ApplicationFault(FaultKind.Conflict,"流程正在使用此表单，请先更换绑定表单或删除对应流程。");
        return await FormRequestAsync<RevisionResult>(HttpMethod.Delete,$"firms/{actor.FirmId}/forms/{id}",new {actor=actor.Id,revision}) != null;
    }

    public async Task<bool> SaveFormAsync(Account actor,Guid id,SaveFormDraft draft)
    {
        if (await RecordedAsync(actor.FirmId,id,draft.Revision+1) != 0) return false;
        return await FormRequestAsync<RevisionResult>(HttpMethod.Put,$"firms/{actor.FirmId}/forms/{id}",
            new { actor=actor.Id,draft.Name,draft.Fields,draft.Layout,draft.Designer,draft.Revision }) != null;
    }
    public async Task<int> PublishFormAsync(Account actor,Guid id,int revision)
    {
        if (await RecordedAsync(actor.FirmId,id,revision+1) != 0) return 0;
        var result = await FormRequestAsync<PublishResult>(HttpMethod.Post,$"firms/{actor.FirmId}/forms/{id}/publish",
            new {actor=actor.Id,revision});
        return result?.Version ?? 0;
    }

    public Task CacheBoundEditionAsync(Guid firmId,Guid id,FormEdition edition) => db.Ado.ExecuteCommandAsync("""
        INSERT INTO wf_bound_form_version(firm_id,form_id,version,name,fields,layout,designer,published_by,published_at)
        VALUES(@firmId,@id,@Version,@Name,CAST(@fields AS jsonb),CAST(@layout AS jsonb),CAST(@designer AS jsonb),@PublishedBy,@PublishedAt) ON CONFLICT DO NOTHING
        """,new {firmId,id,edition.Version,edition.Name,fields=JsonSerializer.Serialize(edition.Fields,JsonDefaults.Web),
            designer=edition.Designer?.GetRawText() ?? "null",layout=edition.Layout?.GetRawText() ?? "null",edition.PublishedBy,edition.PublishedAt});
}

