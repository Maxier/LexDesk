ALTER TABLE app_user ADD COLUMN appearance text
    CHECK (appearance IN ('white','light','mist','cockpit','dark','system'));
