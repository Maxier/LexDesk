-- Executed only against the disposable browser suite, after asynchronous commands finish.
DO $$
BEGIN
    IF (SELECT count(*) FROM wf_approval_current WHERE title LIKE '十人受案%' AND state='已通过') <> 10
       OR (SELECT count(*) FROM wf_approval_current WHERE title LIKE '十人开函%' AND state='已通过') <> 10
       OR (SELECT count(*) FROM wf_approval_current WHERE title LIKE '联审意见书%' AND state='已通过') <> 10
       OR EXISTS(SELECT FROM wf_intake_command WHERE finished_at IS NULL) THEN
        RAISE EXCEPTION 'A concurrent mobile request is missing or incomplete';
    END IF;
    IF (SELECT count(*) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
        WHERE c.title='手机十人会签' AND h.action='通过') <> 10
       OR (SELECT count(DISTINCT actor_name) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
           WHERE c.title='手机十人会签' AND h.action='通过') <> 10 THEN
        RAISE EXCEPTION 'Expected ten different mobile countersigners';
    END IF;
    IF (SELECT count(*) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
        WHERE c.title='十人争审' AND h.action IN ('通过','拒绝','退补')) <> 1
       OR (SELECT count(*) FROM wf_approval_history h JOIN wf_approval_current c USING(firm_id,instance_id)
        WHERE c.title='跨端抢办' AND h.action IN ('通过','拒绝','退补')) <> 1 THEN
        RAISE EXCEPTION 'Expected one decision per disputed task';
    END IF;
    -- Two contracts, two single opinions, ten concurrent opinions and one disputed opinion.
    IF (SELECT count(*) FROM oa_attachment WHERE stamp_record IS NOT NULL) <> 15
       OR (SELECT count(DISTINCT stamp_record) FROM oa_attachment
           WHERE stamp_source IS NOT NULL AND seal_name='手机测试章' AND object_key IS NOT NULL) <> 15 THEN
        RAISE EXCEPTION 'Missing or duplicate stamped document';
    END IF;
END $$;
