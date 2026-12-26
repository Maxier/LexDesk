CREATE TABLE mobile_schedule_reminder (
    id uuid PRIMARY KEY, firm_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES app_user(id),
    entry_id text NOT NULL, channel text NOT NULL CHECK(channel IN ('wechat','app')),
    destination text NOT NULL, week_offset integer NOT NULL CHECK(week_offset >= 0),
    result text NOT NULL DEFAULT 'pending', attempted_at timestamptz,
    FOREIGN KEY (firm_id,entry_id) REFERENCES oa_record(firm_id,id) ON DELETE CASCADE,
    UNIQUE (firm_id,user_id,entry_id,week_offset,channel)
);
CREATE INDEX mobile_schedule_pending ON mobile_schedule_reminder(firm_id,entry_id) WHERE result='pending';
