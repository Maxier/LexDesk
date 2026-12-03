ALTER TABLE flow_template ADD COLUMN deleted_at timestamptz;
ALTER TABLE oa_seal ADD COLUMN deleted_at timestamptz;
DROP INDEX oa_seal_name;
CREATE UNIQUE INDEX oa_seal_name ON oa_seal(firm_id,lower(name)) WHERE deleted_at IS NULL;
DROP INDEX oa_project_case;
CREATE UNIQUE INDEX oa_project_case ON oa_project(firm_id,case_id) WHERE case_id IS NOT NULL AND status <> '已删除';

-- The current routing index excludes retired definitions. Releases and running instances keep their original IDs.
CREATE VIEW wf_current_business_binding AS
SELECT b.* FROM wf_business_binding b
JOIN wf_release r ON (r.firm_id,r.id)=(b.firm_id,b.release_id)
JOIN flow_template t ON (t.firm_id,t.id)=(r.firm_id,r.flow_id)
WHERE t.deleted_at IS NULL;
UPDATE oa_workspace SET revision=revision+1;
