ALTER TABLE firm_role ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 300);
ALTER TABLE firm_role DROP CONSTRAINT firm_role_directory_scope_check;
ALTER TABLE firm_role ADD CONSTRAINT firm_role_directory_scope_check
    CHECK (directory_scope IN ('self', 'team', 'custom', 'firm'));

CREATE TABLE role_directory_team (
    firm_id uuid NOT NULL,
    role_id uuid NOT NULL,
    team_id uuid NOT NULL,
    PRIMARY KEY (role_id, team_id),
    FOREIGN KEY (firm_id, role_id) REFERENCES firm_role(firm_id, id),
    FOREIGN KEY (firm_id, team_id) REFERENCES team(firm_id, id)
);
