CREATE TABLE oa_seal (
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    category text NOT NULL,
    image_key text NOT NULL,
    media_type text NOT NULL CHECK (media_type IN ('image/png','image/jpeg')),
    enabled boolean NOT NULL,
    revision integer NOT NULL CHECK (revision >= 1),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid NOT NULL,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, updated_by) REFERENCES app_user(firm_id, id)
);
CREATE UNIQUE INDEX oa_seal_name ON oa_seal(firm_id, lower(name));
ALTER TABLE oa_attachment
    ADD COLUMN seal_id uuid,
    ADD COLUMN seal_revision integer,
    ADD COLUMN seal_name text,
    ADD FOREIGN KEY (firm_id, seal_id) REFERENCES oa_seal(firm_id, id);

WITH granted AS (
    UPDATE oa_business_role SET menus = menus || '、sealLibrary'
    WHERE id IN ('admin','director') AND 'issued' = ANY(string_to_array(menus,'、'))
      AND NOT ('sealLibrary' = ANY(string_to_array(menus,'、')))
    RETURNING firm_id
)
UPDATE oa_workspace SET revision = revision + 1 WHERE firm_id IN (SELECT firm_id FROM granted);
