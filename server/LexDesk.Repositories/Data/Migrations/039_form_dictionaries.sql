-- One versioned workspace record per firm and dictionary. Unmodified system dictionaries use code defaults.
CREATE TABLE oa_dictionary (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    code text NOT NULL, items text NOT NULL CHECK (jsonb_typeof(items::jsonb) = 'array'),
    PRIMARY KEY (firm_id,id),
    UNIQUE (firm_id,code),
    FOREIGN KEY (firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);

DO $$
DECLARE mapping text := rtrim(pg_get_viewdef('oa_ledger_mapping'::regclass), E'; \n\r');
    documents text := rtrim(pg_get_viewdef('oa_domain_document'::regclass), E'; \n\r');
BEGIN
    EXECUTE 'CREATE OR REPLACE VIEW oa_ledger_mapping AS ' || mapping ||
        ' UNION ALL SELECT ''dictionaries'',''oa_dictionary'',ARRAY[''code'',''items'']::text[]';
    EXECUTE 'CREATE OR REPLACE VIEW oa_domain_document AS ' || documents ||
        ' UNION ALL SELECT firm_id,id,''dictionaries'',title,status,owner_id,team_id,case_id,record_date,
            extra_fields || jsonb_build_object(''code'',code,''items'',items) FROM oa_dictionary';
    WITH changed AS (
        UPDATE oa_business_role SET menus=menus || '、dictionaries',
          "pageOps"=CASE WHEN "pageOps" ? 'rules' THEN "pageOps" || jsonb_build_object('dictionaries',"pageOps"->'rules')
                         ELSE "pageOps" END
        WHERE id IN ('director','system') AND 'rules'=ANY(string_to_array(menus,'、'))
          AND NOT 'dictionaries'=ANY(string_to_array(menus,'、'))
        RETURNING firm_id
    )
    UPDATE oa_workspace SET revision=revision+1 WHERE firm_id IN (SELECT firm_id FROM changed);
END $$;
