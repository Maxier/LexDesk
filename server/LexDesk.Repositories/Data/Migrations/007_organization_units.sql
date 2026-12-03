ALTER TABLE team ADD COLUMN active boolean NOT NULL DEFAULT true,
    ADD COLUMN unit_type text NOT NULL DEFAULT '办案团队' CHECK (unit_type IN ('部门','办案团队'));
ALTER TABLE team DROP CONSTRAINT team_firm_id_name_key;
CREATE UNIQUE INDEX team_active_name ON team(firm_id,name) WHERE active;
