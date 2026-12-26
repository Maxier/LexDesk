-- Login tickets expire after eight hours. Keep revocations until all such
-- tickets have expired, without changing another device's security stamp.
CREATE TABLE revoked_session (
    user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    session_id uuid NOT NULL,
    discard_after timestamptz NOT NULL DEFAULT now()+interval '1 day',
    PRIMARY KEY(user_id,session_id)
);
CREATE INDEX revoked_session_expiry ON revoked_session(discard_after);
