using System.Text.RegularExpressions;
using LexDesk.Common;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;
using static LexDesk.Contracts.Configuration.ConfigurationPermissions;

namespace LexDesk.Services.Configuration;

internal sealed class FirmProfileService(IFirmProfileRepository firms, IConfigurationRepository config,
    ConfigurationAccess access) : IFirmProfileService
{
    private static readonly Dictionary<string,string> Labels = new()
    {
        ["name"]="律所全称", ["shortName"]="律所简称", ["province"]="省份", ["city"]="城市",
        ["address"]="送达地址", ["numberPrefix"]="编号前缀", ["aidCourt"]="法律帮助默认法院",
        ["calculatorRegion"]="办案计算地区", ["civil"]="民事一般格式", ["criminal"]="刑事一般格式", ["aid"]="法律帮助固定格式"
    };

    private static ApplicationFault Invalid(string message) => new(FaultKind.InvalidInput, message);
    private static bool Template(string key) => key is "civil" or "criminal" or "aid";
    private static Dictionary<string,string> Audit(Dictionary<string,string> fields) =>
        fields.ToDictionary(p => Labels.GetValueOrDefault(p.Key,p.Key),p => p.Value);

    private static string Field(string? value, string label, int max)
    {
        var text = value?.Trim() ?? "";
        if (text.Length > max || text.Any(char.IsControl) || text.IndexOfAny(['\ufffe','\uffff']) >= 0)
            throw Invalid($"{label}须为 {max} 字以内的单行文字。");
        return text;
    }

    public async Task<RevisionResult> SaveAsync(Account actor, EditFirmProfile input, IReadOnlyList<FirmTemplate> files)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        if (input.Revision is not int revision || revision is < 0 or int.MaxValue) throw Invalid("请刷新后重新保存。");
        var name = Field(input.Name,"律所全称",80);
        if (name is "" or "律所") throw Invalid("请填写实际律所全称，不能使用默认名称“律所”。");
        var prefix = Field(input.NumberPrefix,"编号前缀",24);
        if (!Regex.IsMatch(prefix,@"^[a-zA-Z0-9\p{IsCJKUnifiedIdeographs}]+$"))
            throw Invalid("编号前缀须为 1 至 24 个汉字、字母或数字。");
        var court = Field(input.AidCourt,"法律帮助默认法院",200).TrimEnd('：',':').Trim();
        if (court.Length > 0 && !court.Contains("法院")) throw Invalid("请填写法院全称或留空。");
        var region = input.CalculatorRegion ?? "auto";
        if (region is not ("general" or "hubei" or "yichang" or "auto")) throw Invalid("请选择有效的计算地区。");
        var profile = new Dictionary<string,string>
        {
            ["shortName"]=Field(input.ShortName,"律所简称",32), ["province"]=Field(input.Province,"省份",32),
            ["city"]=Field(input.City,"城市",32), ["address"]=Field(input.Address,"送达地址",200),
            ["numberPrefix"]=prefix, ["aidCourt"]=court, ["calculatorRegion"]=region
        };
        var keys = files.Select(f => f.Key).Concat(input.Reset).ToArray();
        if (keys.Any(k => !Template(k)) || keys.Distinct().Count() != keys.Length)
            throw Invalid("公函模板类型无效或重复。");
        var templates = new List<FirmTemplate>();
        foreach (var file in files)
        {
            if (Field(file.Filename,"文件名",150).Length <= 5 || !file.Filename.EndsWith(".docx",StringComparison.OrdinalIgnoreCase))
                throw Invalid("公函模板须为 .docx 文件。");
            templates.Add(file with { Content=LetterTemplateValidator.Validate(file.Content) });
        }
        return await access.WriteAsync(actor, async () =>
        {
            var before = await firms.SnapshotAsync(actor.FirmId);
            if (!await firms.SaveAsync(actor.FirmId,revision,name,profile,templates,input.Reset))
                throw ConfigurationAccess.RevisionConflict();
            var after = await firms.SnapshotAsync(actor.FirmId);
            await config.RecordChangeAsync(actor,"firm.save",actor.FirmId,revision+1,Audit(before),Audit(after));
            return new RevisionResult(actor.FirmId,revision+1);
        },ManageRoles);
    }

    public async Task<FirmTemplate> DownloadAsync(Account actor, string key, bool standard)
    {
        await access.RequireAnyAsync(actor, ManageRoles);
        if (!Template(key)) throw Invalid("未知公函模板。");
        if (!standard && await firms.DownloadAsync(actor.FirmId,key) is { } file) return file;
        using var input = typeof(FirmProfileService).Assembly.GetManifestResourceStream($"LexDesk.Letters.{key}.docx")
            ?? throw new ApplicationFault(FaultKind.NotFound,"系统模板缺失。");
        using var output = new MemoryStream();
        await input.CopyToAsync(output);
        return new(key,Labels[key]+".docx",output.ToArray());
    }
}
