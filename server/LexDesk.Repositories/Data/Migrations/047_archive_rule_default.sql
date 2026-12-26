-- Match the archive prefix installed on new workspaces, preserving all local versions.
SELECT oa_write_record(r.firm_id, jsonb_build_object(
    'id','archive-number-default','kind','rules','title','档号规则','date',current_date,
    'owner','','team','','caseId','','status','已生效','history','[]'::jsonb,
    'data',jsonb_build_object('type','档号','value','明档','applies','全所','version','1','effective',current_date)))
FROM (SELECT DISTINCT firm_id FROM oa_business_rule WHERE type='归档材料') r
WHERE NOT EXISTS (SELECT 1 FROM oa_business_rule b WHERE b.firm_id=r.firm_id AND b.type='档号')
  AND NOT EXISTS (SELECT 1 FROM oa_record d WHERE d.firm_id=r.firm_id AND d.id='archive-number-default');
