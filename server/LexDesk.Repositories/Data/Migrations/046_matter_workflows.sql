ALTER TABLE wf_business_binding DROP CONSTRAINT wf_business_binding_business_check,
    ADD CHECK(business IN ('受案','开函','用章','合同审查意见书','开票','退押','归档','报销','借阅','日常申请','项目审批','解除合同')
        OR business ~ '^custom:[0-9a-f-]{36}$');

CREATE TABLE oa_opinion_series (
    firm_id uuid NOT NULL,
    issue_year integer NOT NULL,
    last_number bigint NOT NULL,
    PRIMARY KEY(firm_id,issue_year)
);
CREATE UNIQUE INDEX oa_pending_termination ON oa_case_closure(firm_id,case_id)
    WHERE type='解除委托' AND status IN ('流转中','审批中');
