DO $$
BEGIN
  IF (SELECT count(*) FROM oa_case_party WHERE case_id='old-case') <> 3
     OR (SELECT sum(fee+deposit) FROM oa_receipt_allocation) IS DISTINCT FROM 60
     OR (SELECT count(*) FROM oa_document_history) <> 6
     OR (SELECT count(*) FROM oa_approval_stage WHERE task_id='old-task' AND role_id='old-role') <> 1 THEN
    RAISE EXCEPTION 'Historical parties, money or audit history failed migration';
  END IF;
  IF EXISTS(SELECT 1 FROM oa_record WHERE legacy_document IS NULL) THEN
    RAISE EXCEPTION 'Lost original document';
  END IF;
  IF NOT EXISTS (SELECT FROM oa_case WHERE id='old-case' AND "caseNo"='001'
      AND "intakeNo"='（2026）鄂三立律民代字第001号') THEN
    RAISE EXCEPTION 'Historical intake number or original case number lost';
  END IF;
  UPDATE oa_contract_installment SET amount=123.45 WHERE id='old-contract';
  IF (SELECT body #>> '{data,amount}' FROM oa_workspace_record WHERE id='old-contract') IS DISTINCT FROM '123.45'
     OR (SELECT body #>> '{data,client}' FROM oa_workspace_record WHERE id='old-case') IS DISTINCT FROM '张三、李四' THEN
    RAISE EXCEPTION 'Live projection does not use normalized columns';
  END IF;
END $$;
DO $$
DECLARE
    tenant uuid := (SELECT firm_id FROM oa_case WHERE id='old-case');
    doc jsonb := '{"id":"draft-a","kind":"intake","title":"新受案","status":"草稿","date":"2026-12-31","data":{"type":"民事"},"history":[]}';
BEGIN
    PERFORM oa_write_record(tenant,doc);
    PERFORM oa_write_record(tenant,doc);
    IF (SELECT body #>> '{data,intakeNo}' FROM oa_workspace_record WHERE id='draft-a')
       IS DISTINCT FROM '（2026）鄂三立律民代字第002号' THEN
        RAISE EXCEPTION 'Repeated saves changed the intake number';
    END IF;
    BEGIN
        PERFORM oa_write_record(tenant,doc || '{"id":"import-a","data":{"type":"民事","importId":"old","caseNo":"（2026）鄂三立律民代字第002号"}}');
        RAISE EXCEPTION 'Import allowed to use a reserved intake number';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    PERFORM oa_write_record(tenant,doc || '{"data":{"type":"刑事"}}');
    PERFORM oa_write_record(tenant,doc || '{"id":"draft-b"}');
    PERFORM oa_write_record(tenant,doc || '{"id":"draft-c","date":"2027-01-01"}');
    IF NOT EXISTS (SELECT FROM oa_case WHERE id='draft-a' AND "intakeNo"='（2026）鄂三立律刑代字第001号')
       OR NOT EXISTS (SELECT FROM oa_case WHERE id='draft-b' AND "intakeNo"='（2026）鄂三立律民代字第003号')
       OR NOT EXISTS (SELECT FROM oa_case WHERE id='draft-c' AND "intakeNo"='（2027）鄂三立律民代字第001号') THEN
        RAISE EXCEPTION 'Unexpected intake sequence after type or year changed';
    END IF;
    UPDATE oa_number_series SET last_number=999 WHERE firm_id=tenant AND category='intake:民代' AND number_year=2026;
    PERFORM oa_write_record(tenant,doc || '{"id":"draft-d"}');
    IF NOT EXISTS (SELECT FROM oa_case WHERE id='draft-d' AND "intakeNo"='（2026）鄂三立律民代字第1000号') THEN
        RAISE EXCEPTION 'Intake number truncated beyond 999';
    END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
BEGIN
    BEGIN
        UPDATE oa_receipt SET amount=1 WHERE id='old-receipt';
        RAISE EXCEPTION 'Receipt over-allocation was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE oa_contract_installment SET amount=1 WHERE id='old-contract';
        RAISE EXCEPTION 'Installment over-allocation was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END $$;
