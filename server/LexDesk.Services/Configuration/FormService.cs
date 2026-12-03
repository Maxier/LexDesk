using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;
using static LexDesk.Contracts.Configuration.ConfigurationPermissions;

namespace LexDesk.Services.Configuration;

internal sealed class FormService(IFormRepository forms, IConfigurationRepository configuration, ConfigurationAccess access) : IFormService
{
    public async Task<List<FormComponent>> ComponentsAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await forms.ComponentsAsync();
    }

    public async Task<List<FormSummary>> FormsAsync(Account actor)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await forms.FormsAsync(actor.FirmId);
    }

    public async Task<FormDraft?> FormAsync(Account actor, Guid id)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await forms.FormAsync(actor.FirmId,id);
    }

    public async Task<FormEdition?> FormVersionAsync(Account actor, Guid id, int version)
    {
        await access.RequireAnyAsync(actor, EditFlows, PublishFlows);
        return await forms.FormVersionAsync(actor.FirmId,id,version);
    }

    public Task<RevisionResult> SaveFormAsync(Account actor, Guid id, SaveFormDraft draft) =>
        access.WriteAsync(actor, async () =>
        {
            var name = ConfigurationAccess.ValidateName(draft.Name);
            if (!await forms.SaveFormAsync(actor,id,draft with {Name=name})) throw ConfigurationAccess.RevisionConflict();
            await configuration.RecordChangeAsync(actor,"form.save",id,draft.Revision+1,after:new() { ["表单"] = name });
            return new RevisionResult(id,draft.Revision+1);
        }, EditFlows);

    public Task<RevisionResult> DeleteAsync(Account actor, Guid id, int revision) =>
        access.WriteAsync(actor, async () =>
        {
            if (!await forms.DeleteAsync(actor,id,revision)) throw ConfigurationAccess.RevisionConflict();
            await configuration.RecordChangeAsync(actor,"form.delete",id,revision+1);
            return new RevisionResult(id,revision+1);
        }, EditFlows);

    public Task<PublishResult> PublishFormAsync(Account actor, Guid id, int revision) =>
        access.WriteAsync(actor, async () =>
        {
            var form = await forms.FormAsync(actor.FirmId,id);
            if (form == null) throw ConfigurationAccess.RevisionConflict();
            var version = await forms.PublishFormAsync(actor,id,revision);
            if (version < 1) throw ConfigurationAccess.RevisionConflict();
            await configuration.RecordChangeAsync(actor,"form.publish",id,revision+1,after:new() { ["表单"] = form.Name });
            return new PublishResult(version,revision+1);
        }, PublishFlows);

}

