CREATE TABLE law_firm (
    id uuid PRIMARY KEY,
    name text NOT NULL
);
CREATE TABLE team (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    name text NOT NULL,
    UNIQUE (firm_id, id),
    UNIQUE (firm_id, name)
);
CREATE TABLE app_user (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    username text NOT NULL UNIQUE CHECK (username = lower(username)),
    display_name text NOT NULL,
    password_hash text NOT NULL,
    security_stamp uuid NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    UNIQUE (firm_id, id)
);
CREATE TABLE team_member (
    firm_id uuid NOT NULL,
    user_id uuid NOT NULL,
    team_id uuid NOT NULL,
    PRIMARY KEY (user_id, team_id),
    FOREIGN KEY (firm_id, user_id) REFERENCES app_user(firm_id, id),
    FOREIGN KEY (firm_id, team_id) REFERENCES team(firm_id, id)
);
CREATE INDEX team_member_team_idx ON team_member(team_id);
