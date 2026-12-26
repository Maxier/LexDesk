INSERT INTO law_firm(id,name) VALUES('30000000-0000-0000-0000-000000000001','迁移验收律所');
INSERT INTO oa_workspace(firm_id) SELECT id FROM law_firm;
INSERT INTO oa_record(firm_id,id,body)
SELECT f.id,v.id,jsonb_build_object('id',v.id,'kind',v.kind,'title',v.id,'owner','','team','',
    'caseId',v.case_id,'date','2026-11-01','status',v.status,'data',v.data::jsonb,
    'history','[{"at":"2026-11-01 12:00:00","by":"原经办","action":"登记","note":"留痕"}]'::jsonb)
FROM law_firm f CROSS JOIN (VALUES
  ('old-role','roles','','启用','{"duty":"测试复核"}'),
  ('old-flow','flows','','已发布','{"reviewer":"old-role","process":"受案","version":"1"}'),
  ('old-task','tasks','old-case','审批中','{"source":"old-case","process":"受案","step":"0","version":"1","currentRole":"old-role","flowId":"old-flow","plan":"{\"process\":\"受案\",\"reviewer\":\"old-role\",\"nextRole\":\"old-role\",\"threshold\":\"500\",\"condition\":\"金额达到阈值\"}","snapshot":"{\"amount\":\"120.50\"}"}'),
  ('old-case','intake','','办理中','{"type":"民事","caseNo":"001","client":"张三、李四","opponent":"甲公司","amount":"120.50","note":"原始说明"}'),
  ('old-contract','contracts','old-case','履行中','{"amount":"100.00","installment":"一期","due":"2026-12-01"}'),
  ('old-receipt','receipts','old-case','部分核销','{"amount":"101.00","used":"50.00","held":"10.00","allocations":"[{\"contract\":\"old-contract\",\"fee\":\"50.00\",\"deposit\":\"10.00\",\"date\":\"2026-11-01\"}]"}')
) v(id,kind,case_id,status,data);
