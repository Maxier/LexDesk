using Npgsql;

namespace LexDesk.Api.Mobile;

public sealed class ScheduleReminderWorker(NpgsqlDataSource db, SchedulePush push, IConfiguration config,
    ILogger<ScheduleReminderWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!push.AppReady && !push.WechatReady) return;
        while (!ct.IsCancellationRequested)
        {
            try {
                if (await DeliverNextAsync(ct)) continue;
            } catch (Exception e) when (!ct.IsCancellationRequested) {
                log.LogWarning("Schedule reminder worker unavailable ({Type})", e.GetType().Name);
            }
            await Task.Delay(TimeSpan.FromSeconds(20), ct);
        }
    }
    private async Task<bool> DeliverNextAsync(CancellationToken ct)
    {
        // Claim before contacting the provider. A network timeout after acceptance must not send a second notification.
        await using var claim = db.CreateCommand("""
            WITH due AS (
                SELECT r.id,a.starts FROM mobile_schedule_reminder r
                JOIN app_user u ON u.id=r.user_id AND u.firm_id=r.firm_id AND u.enabled AND u.deleted_at IS NULL
                JOIN oa_calendar_entry e ON e.id=r.entry_id AND e.firm_id=r.firm_id
                CROSS JOIN LATERAL (SELECT (e.day + 7*r.week_offset) + e.time::time AS starts) a
                WHERE r.result='pending' AND e.status='已安排' AND (e.person=u.id::text OR e.owner_id=u.id::text)
                  AND (r.week_offset=0 OR e.repeat='每周')
                  AND (r.channel='wechat' AND @wechat OR r.channel='app' AND @app)
                  AND now() AT TIME ZONE @zone BETWEEN a.starts-make_interval(mins=>COALESCE(NULLIF(e.remind,''),'0')::int)
                    AND a.starts+interval '1 minute'
                ORDER BY a.starts LIMIT 1 FOR UPDATE OF r SKIP LOCKED
            ) UPDATE mobile_schedule_reminder r SET result='attempting',attempted_at=now() FROM due
              WHERE due.id=r.id RETURNING r.id,r.channel,r.destination,due.starts
            """);
        claim.Parameters.AddWithValue("zone", config["MobileReminders:TimeZone"] ?? "Asia/Hong_Kong");
        claim.Parameters.AddWithValue("wechat", push.WechatReady);
        claim.Parameters.AddWithValue("app", push.AppReady);
        Guid id; string channel, destination; DateTime starts;
        await using (var reader = await claim.ExecuteReaderAsync(ct)) {
            if (!await reader.ReadAsync(ct)) return false;
            id=reader.GetGuid(0); channel=reader.GetString(1); destination=reader.GetString(2); starts=reader.GetDateTime(3);
        }
        var result = "failed";
        try { if (await push.DeliverAsync(id,channel,destination,starts,ct)) result="sent"; }
        catch (Exception) when (!ct.IsCancellationRequested) { result="unknown"; }
        await using var finish = db.CreateCommand("UPDATE mobile_schedule_reminder SET result=@result WHERE id=@id");
        finish.Parameters.AddWithValue("result",result);
        finish.Parameters.AddWithValue("id",id);
        await finish.ExecuteNonQueryAsync(ct);
        if(result!="sent") log.LogWarning("Schedule reminder {Id} delivery {Result}",id,result);
        return true;
    }
}
