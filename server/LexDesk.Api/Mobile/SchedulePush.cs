using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace LexDesk.Api.Mobile;

public sealed class SchedulePush(IHttpClientFactory clients, IConfiguration config)
{
    private string Setting(string name) => config["MobileReminders:" + name] ?? "";
    public string Template => Setting("Wechat:TemplateId");
    public bool WechatReady => Template.Length > 0 && Setting("Wechat:AppId").Length > 0 && Setting("Wechat:Secret").Length > 0;
    public bool AppReady => Setting("Getui:AppId").Length > 0 && Setting("Getui:AppKey").Length > 0 && Setting("Getui:MasterSecret").Length > 0;
    private static string Escape(string value) => Uri.EscapeDataString(value);
    public async Task<string?> WechatUserAsync(string code, CancellationToken ct)
    {
        using var http = clients.CreateClient("schedule-push");
        var url = "https://api.weixin.qq.com/sns/jscode2session?appid=" + Escape(Setting("Wechat:AppId"))
            + "&secret=" + Escape(Setting("Wechat:Secret")) + "&grant_type=authorization_code&js_code=" + Escape(code);
        var data = await http.GetFromJsonAsync<JsonElement>(url, ct);
        return data.TryGetProperty("openid", out var id) ? id.GetString() : null;
    }
    public async Task<bool> DeliverAsync(Guid id, string channel, string destination, DateTime appointment, CancellationToken ct)
    {
        const string title = "日程提醒";
        using var http = clients.CreateClient("schedule-push");
        if (channel == "wechat")
        {
            using var tokenResponse = await http.PostAsJsonAsync("https://api.weixin.qq.com/cgi-bin/stable_token",
                new { grant_type = "client_credential", appid = Setting("Wechat:AppId"), secret = Setting("Wechat:Secret") }, ct);
            var token = await tokenResponse.Content.ReadFromJsonAsync<JsonElement>(ct);
            if (!token.TryGetProperty("access_token", out var value)) return false;
            var fields = new Dictionary<string,object> {
                [config["MobileReminders:Wechat:TitleField"] ?? "thing1"] = new { value = title },
                [config["MobileReminders:Wechat:TimeField"] ?? "time2"] = new { value = appointment.ToString("yyyy-MM-dd HH:mm") }
            };
            using var response = await http.PostAsJsonAsync("https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token="
                + Escape(value.GetString()!), new { touser=destination, template_id=Template, page="pages/index/index", data=fields }, ct);
            var result = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
            return result.TryGetProperty("errcode", out var code) && code.GetInt32() == 0;
        }
        var address = "https://restapi.getui.com/v2/" + Escape(Setting("Getui:AppId")) + "/";
        var timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString();
        var key = Setting("Getui:AppKey");
        var sign = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key + timestamp + Setting("Getui:MasterSecret")))).ToLowerInvariant();
        using var auth = await http.PostAsJsonAsync(address + "auth", new { sign, timestamp, appkey=key }, ct);
        var credentials = await auth.Content.ReadFromJsonAsync<JsonElement>(ct);
        if (!credentials.TryGetProperty("data", out var body) || !body.TryGetProperty("token", out var access)) return false;
        http.DefaultRequestHeaders.Add("token", access.GetString());
        var message = "你有一项即将开始的日程，打开工作台查看。";
        var notification = new { title, body=message, click_type="startapp" };
        using var pushed = await http.PostAsJsonAsync(address + "push/single/cid", new {
            request_id=id.ToString("N"), audience=new { cid=new[] {destination} },
            push_message=new { notification }, push_channel=new {
                ios=new { type="notify", aps=new { alert=new { title, body=message }, sound="default" } },
                android=new { ups=new { notification } }
            } }, ct);
        var answer = await pushed.Content.ReadFromJsonAsync<JsonElement>(ct);
        return answer.TryGetProperty("code", out var resultCode) && resultCode.GetInt32() == 0;
    }
}
