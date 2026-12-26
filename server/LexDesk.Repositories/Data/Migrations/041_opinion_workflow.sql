ALTER TABLE wf_business_binding DROP CONSTRAINT wf_business_binding_business_check,
    ADD CHECK(business IN ('受案','开函','用章','合同审查意见书','开票','退押','归档','报销','借阅','日常申请','项目审批')
        OR business ~ '^custom:[0-9a-f-]{36}$');

-- Development builds may have added this column in 040_opinion_workflow.
ALTER TABLE wf_intake_command ADD COLUMN IF NOT EXISTS opinion_attachment_id uuid REFERENCES oa_attachment(id);
CREATE INDEX wf_intake_command_opinion_attachment_idx ON wf_intake_command(opinion_attachment_id)
    WHERE opinion_attachment_id IS NOT NULL;
