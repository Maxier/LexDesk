ALTER TABLE app_user DROP CONSTRAINT app_user_appearance_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_appearance_check
    CHECK (appearance IN ('horizon','white','light','mist','cockpit','dark','system'));
