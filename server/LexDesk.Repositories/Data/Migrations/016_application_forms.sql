CREATE TABLE wf_form (
    firm_id uuid NOT NULL REFERENCES law_firm(id), id uuid NOT NULL, name text NOT NULL,
    fields jsonb NOT NULL, revision integer NOT NULL DEFAULT 1, published integer NOT NULL DEFAULT 0,
    dirty boolean NOT NULL DEFAULT true, PRIMARY KEY(firm_id,id)
);
CREATE TABLE wf_form_version (
    firm_id uuid NOT NULL, form_id uuid NOT NULL, version integer NOT NULL, name text NOT NULL,
    fields jsonb NOT NULL, published_by uuid NOT NULL REFERENCES app_user(id), published_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(firm_id,form_id,version), FOREIGN KEY(firm_id,form_id) REFERENCES wf_form
);
ALTER TABLE wf_release ADD COLUMN form_id uuid, ADD COLUMN form_version integer,
    ADD FOREIGN KEY(firm_id,form_id,form_version) REFERENCES wf_form_version,
    ADD CHECK ((form_id IS NULL) = (form_version IS NULL)),
    ADD CHECK (business<>'自定义申请' OR form_id IS NOT NULL);
ALTER TABLE wf_business_binding DROP CONSTRAINT wf_business_binding_business_check,
    ADD CHECK(business IN ('受案','开函','用章','开票','退押','归档','报销','借阅','日常申请') OR business ~ '^custom:[0-9a-f-]{36}$');

CREATE TABLE oa_form_application (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "releaseId" bigint NOT NULL, "formId" uuid NOT NULL, "formVersion" integer NOT NULL, snapshot jsonb NOT NULL,
    PRIMARY KEY(firm_id,id), FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"releaseId") REFERENCES wf_release(firm_id,id),
    FOREIGN KEY(firm_id,"formId","formVersion") REFERENCES wf_form_version
);
DO $$
DECLARE prior text;
BEGIN
    prior := rtrim(pg_get_viewdef('oa_ledger_mapping'::regclass), E'; \n\r');
    EXECUTE 'CREATE OR REPLACE VIEW oa_ledger_mapping AS ' || prior ||
        ' UNION ALL SELECT ''applications'', ''oa_form_application'', ARRAY[''releaseId'',''formId'',''formVersion'',''snapshot'']::text[]';
    prior := rtrim(pg_get_viewdef('oa_domain_document'::regclass), E'; \n\r');
    EXECUTE 'CREATE OR REPLACE VIEW oa_domain_document AS ' || prior ||
        ' UNION ALL SELECT firm_id,id,''applications'',title,status,owner_id,team_id,case_id,record_date,
        extra_fields || jsonb_build_object(''releaseId'',"releaseId"::text,''formId'',"formId"::text,
        ''formVersion'',"formVersion"::text,''snapshot'',snapshot::text) FROM oa_form_application';
END $$;

UPDATE oa_business_role SET menus=menus||'、launch',
    "pageOps"=CASE WHEN "pageOps" ? 'initiated' THEN "pageOps" || jsonb_build_object('launch',"pageOps"->'initiated') ELSE "pageOps" END
    WHERE 'initiated'=ANY(string_to_array(menus,'、')) AND NOT ('launch'=ANY(string_to_array(menus,'、')));
UPDATE oa_workspace SET revision=revision+1;

CREATE OR REPLACE FUNCTION wf_activate(f uuid,t uuid,v integer) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE rel bigint; g jsonb; biz text; team_key_value text;
BEGIN
  SELECT graph INTO STRICT g FROM flow_version WHERE firm_id=f AND flow_id=t AND version=v;
  biz:=coalesce(g->>'business','受案');
  INSERT INTO wf_release(firm_id,flow_id,version,business,form_id,form_version) VALUES(f,t,v,biz,(g->>'formId')::uuid,(g->>'formVersion')::int) RETURNING id INTO rel;
  INSERT INTO wf_node SELECT rel,n->>'id',n FROM jsonb_array_elements(g->'nodes') n;
  INSERT INTO wf_edge SELECT rel,e->>'source',coalesce(e->>'branch',''),e->>'target' FROM jsonb_array_elements(g->'edges') e;
  WITH picked AS (SELECT n.node_id,r.id,r.business_key FROM wf_node n
     CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(n.properties->'roleIds')='array' THEN n.properties->'roleIds'
     WHEN n.properties->>'roleId' IS NOT NULL THEN jsonb_build_array(n.properties->'roleId') ELSE '[]'::jsonb END) x
     JOIN wf_role_catalog r ON r.id=x::uuid AND r.firm_id=f WHERE n.release_id=rel AND n.properties->>'kind'='approval'),
  firm_links AS (INSERT INTO wf_node_role SELECT DISTINCT rel,node_id,id FROM picked WHERE business_key IS NULL)
  INSERT INTO wf_node_business_role SELECT DISTINCT rel,node_id,id FROM picked WHERE business_key IS NOT NULL;
  DELETE FROM wf_business_binding b USING wf_release r WHERE b.release_id=r.id AND r.flow_id=t AND b.firm_id=f;
  FOREACH team_key_value IN ARRAY CASE WHEN coalesce(g->>'teams','')='' THEN ARRAY[''] ELSE string_to_array(g->>'teams','、') END LOOP
    IF team_key_value<>'' AND NOT EXISTS(SELECT FROM team WHERE firm_id=f AND id::text=team_key_value) THEN RAISE EXCEPTION '无效的团队范围'; END IF;
    INSERT INTO wf_business_binding VALUES(f,CASE WHEN biz='自定义申请' THEN 'custom:'||t::text ELSE biz END,team_key_value,rel)
    ON CONFLICT(firm_id,business,team_key) DO UPDATE SET release_id=excluded.release_id;
  END LOOP;
  IF biz='受案' THEN
    INSERT INTO wf_intake_binding VALUES(f,rel) ON CONFLICT(firm_id) DO UPDATE SET release_id=excluded.release_id;
  END IF;
  RETURN rel;
END $$;
