CREATE TABLE firm_role (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    name text NOT NULL,
    enabled boolean NOT NULL,
    permissions jsonb NOT NULL CHECK (jsonb_typeof(permissions) = 'array'),
    revision integer NOT NULL DEFAULT 1,
    UNIQUE (firm_id,id),
    UNIQUE (firm_id,name)
);
CREATE TABLE role_member (
    firm_id uuid NOT NULL,
    role_id uuid NOT NULL,
    user_id uuid NOT NULL,
    PRIMARY KEY (role_id,user_id),
    FOREIGN KEY (firm_id,role_id) REFERENCES firm_role(firm_id,id),
    FOREIGN KEY (firm_id,user_id) REFERENCES app_user(firm_id,id)
);
CREATE INDEX role_member_user ON role_member(firm_id,user_id);
CREATE TABLE flow_template (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    name text NOT NULL,
    graph jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    published integer NOT NULL DEFAULT 0,
    dirty boolean NOT NULL DEFAULT true,
    UNIQUE (firm_id, id)
);
CREATE TABLE flow_version (
    firm_id uuid NOT NULL,
    flow_id uuid NOT NULL,
    version integer NOT NULL,
    name text NOT NULL,
    graph jsonb NOT NULL,
    published_by uuid NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(flow_id,version),
    FOREIGN KEY(firm_id,flow_id) REFERENCES flow_template(firm_id,id),
    FOREIGN KEY(firm_id,published_by) REFERENCES app_user(firm_id,id)
);
CREATE TABLE configuration_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    firm_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    target_id uuid NOT NULL,
    revision integer NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY(firm_id,actor_id) REFERENCES app_user(firm_id,id)
);
