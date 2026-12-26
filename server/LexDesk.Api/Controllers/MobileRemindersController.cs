using LexDesk.Api.Identity;
using LexDesk.Api.Mobile;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace LexDesk.Api.Controllers;

[Authorize, ApiController, Route("api/mobile/reminders")]
public sealed class MobileRemindersController(SchedulePush push, NpgsqlDataSource db, IAntiforgery csrf,
    IWorkspaceService workspace, IConfiguration config) : ControllerBase
{
    public sealed record Registration(string EntryId, DateOnly Day, string Channel, string Credential);

    [HttpGet]
    public IActionResult Options() => Ok(new { wechatTemplate=push.WechatReady ? push.Template : "", app=push.AppReady });

    [HttpPost]
    public async Task<IActionResult> Register(Registration request, CancellationToken ct)
    {
        if (!await csrf.IsRequestValidAsync(HttpContext)) return BadRequest();
        if (string.IsNullOrWhiteSpace(request.Credential) || request.Credential.Length>256 ||
            !(request.Channel=="wechat" && push.WechatReady || request.Channel=="app" && push.AppReady))
            return BadRequest(new {message="当前通知渠道未就绪"});
        var account=HttpContext.SessionAccount();
        var visible=await workspace.QueryAsync(account,"work",new Dictionary<string,string>{{"page","calendar"}},ct);
        if(!visible.EnumerateArray().Any(row=>row.GetProperty("id").GetString()==request.EntryId)) return Forbid();
        var destination=request.Channel=="wechat" ? await push.WechatUserAsync(request.Credential,ct) : request.Credential;
        if(string.IsNullOrEmpty(destination)) return BadRequest(new {message="微信授权已过期，请重试"});
        await using var cmd=db.CreateCommand("""
            INSERT INTO mobile_schedule_reminder(id,firm_id,user_id,entry_id,week_offset,channel,destination)
            SELECT @id,@firm,@user,e.id,(@day-e.day)/7,@channel,@destination FROM oa_calendar_entry e
            WHERE e.firm_id=@firm AND e.id=@entry AND e.status='已安排' AND (@user::text=e.owner_id OR @user::text=e.person)
              AND (@day=e.day OR (e.repeat='每周' AND @day>=e.day AND mod(@day-e.day,7)=0))
              AND @day+e.time::time > now() AT TIME ZONE @zone
            ON CONFLICT (firm_id,user_id,entry_id,week_offset,channel) DO UPDATE SET
              destination=excluded.destination, result='pending' WHERE mobile_schedule_reminder.result IN ('pending','failed')
            """);
        cmd.Parameters.AddWithValue("firm",account.FirmId); cmd.Parameters.AddWithValue("user",account.Id);
        cmd.Parameters.AddWithValue("id",Guid.NewGuid()); cmd.Parameters.AddWithValue("entry",request.EntryId);
        cmd.Parameters.AddWithValue("day",request.Day); cmd.Parameters.AddWithValue("channel",request.Channel);
        cmd.Parameters.AddWithValue("destination",destination);
        cmd.Parameters.AddWithValue("zone",config["MobileReminders:TimeZone"] ?? "Asia/Hong_Kong");
        return await cmd.ExecuteNonQueryAsync(ct)==1 ? NoContent() : Conflict(new {message="本次日程已过期、已发送或已改期"});
    }
}
