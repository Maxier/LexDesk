DO $$
DECLARE pr oa_project;
BEGIN
    SELECT * INTO STRICT pr FROM oa_project WHERE client='项目测试客户';
    IF pr.status<>'已归档' OR pr.scope<>'两份合同' OR pr.budget<>2800
        OR (SELECT sum(hours) FROM oa_project_time_entry WHERE firm_id=pr.firm_id AND "projectId"=pr.id)<>2.5
        OR (SELECT count(*) FROM oa_project_stage WHERE firm_id=pr.firm_id AND "projectId"=pr.id AND status='已完成')<>3
        OR NOT EXISTS (SELECT FROM oa_project_archive WHERE firm_id=pr.firm_id AND "projectId"=pr.id AND jsonb_array_length(manifest::jsonb)=2)
        OR (SELECT count(*) FROM oa_project_document_version v JOIN oa_record_attachment l ON (l.firm_id,l.record_id)=(v.firm_id,v.id)
            JOIN oa_attachment a ON (a.firm_id,a.id)=(l.firm_id,l.attachment_id)
            WHERE v.firm_id=pr.firm_id AND v."projectId"=pr.id AND a.object_key IS NOT NULL)<>2
        OR (SELECT count(*) FROM wf_approval_current c JOIN oa_office_request o ON (o.firm_id,o.id)=(c.firm_id,c.source_id)
            WHERE o.firm_id=pr.firm_id AND o.extra_fields->>'projectId'=pr.id AND c.business='项目审批' AND c.state='已通过')<>4
    THEN RAISE EXCEPTION '项目、附件、工时、归档或审批记录未完整落库'; END IF;
END $$;
