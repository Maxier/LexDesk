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
  UPDATE oa_contract_installment SET amount=123.45 WHERE id='old-contract';
  IF (SELECT body #>> '{data,amount}' FROM oa_workspace_record WHERE id='old-contract') IS DISTINCT FROM '123.45'
     OR (SELECT body #>> '{data,client}' FROM oa_workspace_record WHERE id='old-case') IS DISTINCT FROM '张三、李四' THEN
    RAISE EXCEPTION 'Live projection does not use normalized columns';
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
