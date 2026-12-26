-- Extend the built-in roles for paper archive handover and the deposit register.
-- Preserve existing page overrides when adding a new global operation.
WITH grants(role_id, page, ops) AS (VALUES
    ('admin', 'archives', '["编辑"]'::jsonb),
    ('finance', 'archives', '["编辑"]'::jsonb),
    ('finance', 'advisers', '[]'::jsonb),
    ('system', 'deposits', '["导出"]'::jsonb)
), additions AS (
    SELECT r.firm_id, r.id, string_agg(g.page,'、' ORDER BY g.page) AS pages,
           jsonb_object_agg(g.page,g.ops) AS overrides
      FROM oa_business_role r JOIN grants g ON r.id=g.role_id
     WHERE NOT g.page=ANY(string_to_array(coalesce(r.menus,''),'、'))
     GROUP BY r.firm_id,r.id
), changed AS (
    UPDATE oa_business_role r SET menus=concat_ws('、',nullif(r.menus,''),a.pages),
        actions=CASE WHEN r.id='system' AND NOT '导出'=ANY(string_to_array(r.actions,'、')) THEN concat_ws('、',r.actions,'导出') ELSE r.actions END,
        "pageOps"=(CASE WHEN r.id='system' AND NOT '导出'=ANY(string_to_array(r.actions,'、'))
            THEN (SELECT coalesce(jsonb_object_agg(page,to_jsonb(string_to_array(r.actions,'、'))),'{}'::jsonb)
                    FROM unnest(string_to_array(r.menus,'、')) page)
            ELSE '{}'::jsonb END) || coalesce(r."pageOps",'{}'::jsonb) || a.overrides
      FROM additions a WHERE (r.firm_id,r.id)=(a.firm_id,a.id)
    RETURNING r.firm_id
) UPDATE oa_workspace SET revision=revision+1 WHERE firm_id IN (SELECT firm_id FROM changed);
