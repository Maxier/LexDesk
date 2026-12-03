ALTER TABLE configuration_audit
    ADD COLUMN actor_name text,
    ADD COLUMN before_values jsonb,
    ADD COLUMN after_values jsonb;
CREATE INDEX configuration_audit_firm_time ON configuration_audit(firm_id,recorded_at DESC);
