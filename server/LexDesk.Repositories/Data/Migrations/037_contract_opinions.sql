CREATE TABLE oa_contract_opinion (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    recipient text, placement text, note text, "issuedDay" date, "stampedFile" text, "reviewedBy" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,case_id) REFERENCES oa_case(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_contract_opinion_case ON oa_contract_opinion(firm_id,case_id);
ALTER TABLE oa_seal ADD COLUMN opinion_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX oa_one_opinion_seal ON oa_seal(firm_id) WHERE opinion_default;

DO $$
DECLARE mapping text := rtrim(pg_get_viewdef('oa_ledger_mapping'::regclass), E'; \n\r');
    documents text := rtrim(pg_get_viewdef('oa_domain_document'::regclass), E'; \n\r');
    fields text[] := ARRAY['recipient','placement','note','issuedDay','stampedFile','reviewedBy'];
    tenant uuid;
BEGIN
    EXECUTE 'CREATE OR REPLACE VIEW oa_ledger_mapping AS ' || mapping ||
        format(' UNION ALL SELECT ''opinions'',''oa_contract_opinion'',%L::text[]',fields);
    EXECUTE 'CREATE OR REPLACE VIEW oa_domain_document AS ' || documents ||
        format(' UNION ALL SELECT firm_id,id,''opinions'',title,status,owner_id,team_id,case_id,record_date,
            extra_fields || coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each_text(to_jsonb(t)) e(k,v)
            WHERE k=ANY(%L::text[]) AND v IS NOT NULL),''{}''::jsonb) FROM oa_contract_opinion t',fields);
    UPDATE oa_business_role SET menus=menus || '、opinions',
        "pageOps"=CASE WHEN "pageOps" ? 'seals' THEN "pageOps" || jsonb_build_object('opinions',"pageOps"->'seals')
                        ELSE "pageOps" END
    WHERE 'seals'=ANY(string_to_array(menus,'、')) AND NOT 'opinions'=ANY(string_to_array(menus,'、'));
    FOR tenant IN SELECT firm_id FROM oa_business_role WHERE id='director' LOOP
        PERFORM oa_write_record(tenant,jsonb_build_object(
            'id','opinionReviewer','kind','roles','title','合同审查意见书审核人','status','启用',
            'date',current_date,'history','[]'::jsonb,'data',jsonb_build_object(
                'menus','home、messages、pending、handled、opinions','actions','审批',
                'scope','本人','duty','审核合同审查意见书','pageOps','{}')));
        UPDATE oa_workspace SET revision=revision+1 WHERE firm_id=tenant;
    END LOOP;
END $$;
