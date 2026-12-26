-- The broker still carries only an outbox ID. An invalidation can target other
-- sessions (e.g. marking a notification read) without creating a new inbox item.
ALTER TABLE oa_outbox
    ADD COLUMN realtime_users uuid[] NOT NULL DEFAULT '{}',
    ADD COLUMN pushed_at timestamptz;

-- Include former candidates when a task is reassigned, withdrawn or completed.
CREATE INDEX oa_notification_source_idx ON oa_notification(firm_id, source);
