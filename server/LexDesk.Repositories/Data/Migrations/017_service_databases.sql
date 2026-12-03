ALTER TABLE wf_intake_instance ADD COLUMN activity_path jsonb NOT NULL DEFAULT '[]';
DO $$
BEGIN
    IF to_regclass(current_schema() || '.act_hi_actinst') IS NOT NULL THEN
        UPDATE wf_intake_instance i SET activity_path=(
            SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY seq),'[]')
            FROM wf_intake_steps(i.firm_id,i.instance_id) s);
    END IF;
END $$;
CREATE OR REPLACE FUNCTION wf_intake_steps(tenant uuid, instance text)
RETURNS TABLE(seq bigint,node_name text,node_type text,started_at timestamp,finished_at timestamp)
LANGUAGE sql STABLE AS $$
    SELECT a.ord,a.item->>'node_name',a.item->>'node_type',
           (a.item->>'started_at')::timestamp,(a.item->>'finished_at')::timestamp
    FROM wf_intake_instance i CROSS JOIN LATERAL jsonb_array_elements(i.activity_path) WITH ORDINALITY a(item,ord)
    WHERE i.firm_id=tenant AND i.instance_id=instance ORDER BY a.ord
$$;

-- Keep immutable editions referenced by local foreign keys. New drafts live in the designer service.
ALTER TABLE wf_form RENAME TO legacy_form_draft;
ALTER TABLE wf_form_version RENAME TO wf_bound_form_version;
ALTER TABLE wf_bound_form_version DROP CONSTRAINT wf_form_version_firm_id_form_id_fkey;

UPDATE configuration_audit a SET after_values=coalesce(nullif(after_values,'null'::jsonb),'{}') || jsonb_build_object('表单',f.name)
FROM legacy_form_draft f WHERE a.action LIKE 'form.%' AND (a.firm_id,a.target_id)=(f.firm_id,f.id);
UPDATE oa_business_role SET menus=menus||'、forms',
    "pageOps"=CASE WHEN "pageOps" ? 'flows' THEN "pageOps" || jsonb_build_object('forms',"pageOps"->'flows') ELSE "pageOps" END
    WHERE 'flows'=ANY(string_to_array(menus,'、')) AND NOT ('forms'=ANY(string_to_array(menus,'、')));
UPDATE oa_workspace SET revision=revision+1;
