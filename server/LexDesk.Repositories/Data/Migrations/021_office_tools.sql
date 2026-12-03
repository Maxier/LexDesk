CREATE TABLE oa_document_conversion (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    source_name text NOT NULL,
    result_name text NOT NULL,
    contents bytea,
    error text,
    CHECK ((contents IS NULL) <> (error IS NULL)),
    FOREIGN KEY (firm_id, user_id) REFERENCES app_user(firm_id, id)
);
CREATE INDEX oa_document_conversion_owner ON oa_document_conversion(firm_id, user_id, created_at DESC, id DESC);

UPDATE oa_business_role SET menus=menus||'、tools'
WHERE 'home'=ANY(string_to_array(menus,'、')) AND NOT ('tools'=ANY(string_to_array(menus,'、')));
UPDATE oa_workspace SET revision=revision+1;
