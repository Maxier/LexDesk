-- A pre-upgrade case with money held and a refund returned for correction.
-- Modern users cannot create this state via a new refund application.
DO $$
DECLARE
    tenant uuid;
    owner_id uuid;
    base jsonb;
BEGIN
    IF current_database() !~ '^lexdesk_test_[a-f0-9]{32}$' THEN
        RAISE EXCEPTION 'A disposable test database is required';
    END IF;
    SELECT firm_id,id INTO STRICT tenant,owner_id FROM app_user WHERE username='admin';
    INSERT INTO oa_workspace(firm_id) VALUES(tenant) ON CONFLICT DO NOTHING;
    base := jsonb_build_object('owner',owner_id::text,'team','','caseId','legacy-held','date','2024-01-01','history','[]'::jsonb);
    PERFORM oa_write_record(tenant,base || '{"id":"legacy-held","kind":"intake","caseId":"","title":"历史已归档委托","status":"已归档",
       "data":{"caseNo":"QA-2024-077","type":"民事","client":"历史客户"}}'::jsonb);
    PERFORM oa_write_record(tenant,base || '{"id":"legacy-cash","kind":"cashDeposits","title":"历史实收","status":"已收押",
       "data":{"depositType":"公函押金","amount":"500","voucher":"LEGACY-CASH"}}'::jsonb);
    PERFORM oa_write_record(tenant,base || '{"id":"legacy-refund","kind":"deposits","title":"历史待补正退押","status":"待补正",
       "data":{"depositType":"公函押金","amount":"400","account":"测试账户"}}'::jsonb);
END $$;
