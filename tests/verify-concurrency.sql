DO $$
BEGIN
    IF (SELECT last_value FROM test_intake_attempt) <> 2
       OR (SELECT count(*) FROM oa_case WHERE title='并发回滚受案') <> 1 THEN
        RAISE EXCEPTION 'Expected one aborted and one committed intake, without replaying the duplicate';
    END IF;
END $$;

DO $$
BEGIN
    IF (SELECT count(DISTINCT actor_name) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
        WHERE c.title='十人全员会签' AND h.action='通过') <> 10
       OR (SELECT count(*) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
           WHERE c.title='十人全员会签' AND h.action='通过') <> 10 THEN
        RAISE EXCEPTION 'Expected exactly one signature per participant';
    END IF;
    IF (SELECT count(*) FROM wf_approval_current WHERE title='同一请求十次重发') <> 1
       OR (SELECT count(*) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
           WHERE c.title='意见冲突公函' AND h.action IN ('通过','拒绝','退补')) <> 1
       OR (SELECT count(*) FROM wf_approval_current WHERE title LIKE '并发公函%' AND state='已通过') <> 10
       OR (SELECT count(*) FROM wf_approval_current WHERE title LIKE '批量送审受案%' AND state='已通过') <> 10 THEN
        RAISE EXCEPTION 'A concurrent application or approval was lost or duplicated';
    END IF;
    IF (SELECT count(*) FROM oa_attachment WHERE stamp_record IS NOT NULL) <> 11
       OR (SELECT count(DISTINCT stamp_record) FROM oa_attachment
           WHERE stamp_source IS NOT NULL AND seal_name='并发测试章' AND object_key IS NOT NULL) <> 11 THEN
        RAISE EXCEPTION 'Expected exactly one stamped attachment per approved document';
    END IF;
    IF (SELECT count(*) FROM oa_deposit_refund WHERE status='已退款') <> 2
       OR (SELECT sum(amount) FROM oa_deposit_refund WHERE status='已退款') IS DISTINCT FROM 500
       OR EXISTS(SELECT FROM wf_intake_command WHERE finished_at IS NULL) THEN
        RAISE EXCEPTION 'Payment mismatch or unfinished engine command';
    END IF;
END $$;
