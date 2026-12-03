-- Older workspaces can already have their own versions of a rule. Keep those
-- versions, including retired rules, when installing newly available presets.
DO $$
DECLARE
    tenant uuid;
    preset record;
    changed boolean;
BEGIN
    FOR tenant IN SELECT firm_id FROM oa_business_role WHERE id = 'director' LOOP
        changed := false;
        FOR preset IN SELECT * FROM (VALUES
            ('intake-risk-criminal', '风险代理准入', '刑事', '禁止'),
            ('intake-risk-administrative', '风险代理准入', '行政', '禁止'),
            ('intake-risk-family', '风险代理准入', '婚姻、离婚、继承', '禁止'),
            ('intake-risk-benefits', '风险代理准入', '社会保险待遇、最低生活保障、赡养费、抚养费、扶养费、抚恤金、救济金', '禁止'),
            ('intake-risk-workers', '风险代理准入', '工伤赔偿、劳动报酬、农民工', '禁止'),
            ('intake-risk-state', '风险代理准入', '国家赔偿', '禁止'),
            ('intake-risk-group', '风险代理准入', '群体性诉讼、集团诉讼', '禁止'),
            ('intake-risk-default', '风险代理准入', '全所', '允许'),
            ('interview-days', '笔录日期容差', '全所', '2'),
            ('letter-intro', '文书模板', '介绍信', '兹介绍本所承办律师前往贵单位办理本函所列事项，请予接洽。'),
            ('letter-proof', '文书模板', '调查专用证明', '兹证明本所承办律师因办理本函所列案件，需向贵单位调查相关材料，请予协助。'),
            ('letter-visit', '文书模板', '刑事会见函', '本所承办律师受委托办理本函所列刑事案件，现申请会见当事人。'),
            ('letter-attorney', '文书模板', '律师函', '本所接受委托，就下列事项向贵单位致函。'),
            ('letter-population', '文书模板', '人口信息查询', '因办理所列案件，本所承办律师申请查询相关人口登记信息。'),
            ('letter-opinion', '文书模板', '法律意见书', '本所接受委托，就所列事项出具法律意见。'),
            ('letter-bid', '文书模板', '投标报价', '本所就所列项目提交法律服务报价。')
        ) AS presets(id, type, applies, value) LOOP
            IF EXISTS (SELECT 1 FROM oa_record WHERE firm_id = tenant AND id = preset.id)
                OR EXISTS (SELECT 1 FROM oa_business_rule WHERE firm_id = tenant
                           AND type = preset.type AND applies = preset.applies) THEN
                CONTINUE;
            END IF;
            PERFORM oa_write_record(tenant, jsonb_build_object(
                'id', preset.id, 'kind', 'rules', 'title', preset.applies || ' · ' || preset.type,
                'status', '已生效', 'date', current_date, 'history', '[]'::jsonb,
                'data', jsonb_build_object('type', preset.type, 'applies', preset.applies,
                    'value', preset.value, 'version', '1', 'effective', '2000-01-01')));
            changed := true;
        END LOOP;
        IF changed THEN
            UPDATE oa_workspace SET revision = revision + 1 WHERE firm_id = tenant;
        END IF;
    END LOOP;
END $$;
