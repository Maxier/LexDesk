ALTER TABLE app_user ADD COLUMN revision integer NOT NULL DEFAULT 1,
    ADD COLUMN deleted_at timestamptz,
    ADD CONSTRAINT app_user_deleted_is_disabled CHECK (deleted_at IS NULL OR NOT enabled);

ALTER TABLE firm_role ADD COLUMN deleted_at timestamptz,
    ADD CONSTRAINT firm_role_deleted_is_disabled CHECK (deleted_at IS NULL OR NOT enabled),
    DROP CONSTRAINT firm_role_firm_id_name_key;

CREATE UNIQUE INDEX firm_role_active_name ON firm_role(firm_id, name) WHERE deleted_at IS NULL;
