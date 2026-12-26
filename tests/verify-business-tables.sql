DO $$
BEGIN
  IF EXISTS (SELECT FROM oa_attachment WHERE object_key IS NULL OR contents IS NOT NULL)
     OR EXISTS (SELECT FROM oa_import_batch WHERE object_key IS NULL OR source_file IS NOT NULL)
     OR NOT EXISTS (SELECT FROM oa_document_conversion WHERE object_key IS NOT NULL AND contents IS NULL AND error IS NULL)
     OR NOT EXISTS (SELECT FROM oa_attachment a JOIN oa_attachment src ON src.id=a.stamp_source AND src.firm_id=a.firm_id
                    JOIN oa_seal s ON (s.firm_id,s.id)=(a.firm_id,a.seal_id)
                    WHERE a.stamp_record IS NOT NULL AND a.seal_image_key<>s.image_key AND a.seal_name='一号公章'
                      AND a.seal_revision<s.revision AND a.object_key <> src.object_key)
     OR NOT EXISTS (SELECT 1 FROM oa_case WHERE "caseNo"='H-20')
     OR (SELECT count(*) FROM oa_import_batch_row WHERE record_id IS NOT NULL) <> 505
     OR (SELECT count(*) FROM oa_import_batch WHERE committed_at IS NOT NULL) <> 2
     OR EXISTS (SELECT unnest(ARRAY['受案','开函','用章','开票','归档','报销','借阅','日常申请'])
         EXCEPT SELECT c.business FROM wf_approval_current c JOIN act_hi_procinst h ON h.proc_inst_id_=c.instance_id
         WHERE c.state='已通过' AND h.end_time_ IS NOT NULL)
     OR NOT EXISTS (SELECT FROM oa_deposit_refund WHERE extra_fields->>'depositType'='公函押金' AND status='已退款' AND amount=500)
     OR NOT EXISTS (SELECT FROM oa_approval_task WHERE status='已通过')
     OR NOT EXISTS (SELECT FROM wf_intake_current c JOIN act_hi_procinst h ON h.proc_inst_id_=c.instance_id
        WHERE c.state='已通过' AND h.end_time_ IS NOT NULL AND c.version=1 AND cardinality(c.pending_people)=0)
     OR NOT EXISTS (SELECT FROM wf_intake_history a JOIN act_hi_taskinst t ON t.id_=a.engine_task
        WHERE a.node_name='收费复核' AND a.action='通过' AND a.version=1 AND t.end_time_ IS NOT NULL)
     OR NOT EXISTS (SELECT FROM wf_node_role nr JOIN wf_node n USING(release_id,node_id) WHERE n.properties->>'kind'='approval')
     OR NOT EXISTS (SELECT FROM oa_deposit_refund WHERE extra_fields->>'depositType'='归档保证金' AND status='已退款' AND amount=125)
     OR NOT EXISTS (SELECT FROM oa_income_distribution WHERE extra_fields->>'shareRole'='主办' AND status='已付款' AND net=1235)
     OR NOT EXISTS (SELECT FROM oa_office_request WHERE type='请假' AND extra_fields->>'leaveDuration'='2.5 小时')
     OR NOT EXISTS (SELECT FROM oa_archive_loan WHERE status='已归还')
     OR NOT EXISTS (SELECT FROM oa_record_attachment a JOIN oa_case_file f ON (f.firm_id,f.id)=(a.firm_id,a.record_id))
     OR NOT EXISTS (SELECT FROM oa_receipt_allocation WHERE fee>0)
     OR EXISTS (SELECT FROM oa_record WHERE legacy_document IS NOT NULL) THEN
    RAISE EXCEPTION 'Missing relational data after API transactions';
  END IF;
END $$;
