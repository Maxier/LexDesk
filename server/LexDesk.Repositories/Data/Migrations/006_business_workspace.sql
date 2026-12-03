CREATE TABLE oa_workspace (
    firm_id uuid PRIMARY KEY REFERENCES law_firm(id),
    revision bigint NOT NULL DEFAULT 0,
    delivery bigint NOT NULL DEFAULT 0,
    serial integer NOT NULL DEFAULT 1000
);
CREATE TABLE oa_record (
    firm_id uuid NOT NULL REFERENCES oa_workspace(firm_id),
    id text NOT NULL,
    body jsonb NOT NULL,
    PRIMARY KEY (firm_id, id),
    CHECK (id = body->>'id')
);
CREATE INDEX oa_record_kind ON oa_record(firm_id, (body->>'kind'));
CREATE TABLE oa_command (
    firm_id uuid NOT NULL REFERENCES oa_workspace(firm_id),
    id uuid NOT NULL,
    actor uuid NOT NULL,
    fingerprint text NOT NULL,
    module text NOT NULL,
    operation text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,actor) REFERENCES app_user(firm_id,id)
);
CREATE TABLE oa_outbox (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL REFERENCES oa_workspace(firm_id),
    notifications text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    consumed_at timestamptz
);
CREATE INDEX oa_outbox_pending ON oa_outbox(created_at) WHERE published_at IS NULL;
CREATE TABLE oa_inbox (
    firm_id uuid NOT NULL, event_id text NOT NULL,
    PRIMARY KEY(firm_id,event_id),
    FOREIGN KEY(firm_id,event_id) REFERENCES oa_record(firm_id,id)
);
CREATE TABLE oa_attachment (
    id uuid PRIMARY KEY, firm_id uuid NOT NULL, owner_id uuid NOT NULL,
    filename text NOT NULL, media_type text NOT NULL, contents bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY(firm_id,owner_id) REFERENCES app_user(firm_id,id)
);
-- These IDs belong exclusively to the two accounts' seeded development roles.
UPDATE firm_role SET permissions=permissions || '["oa.director"]'::jsonb
WHERE firm_id='766abca2-7d26-42c1-b32e-baf7a55ea700' AND id='21bb495a-8a4b-469c-82ac-f001bad00001' AND revision=1;
UPDATE firm_role SET permissions=permissions || '["oa.reviewer"]'::jsonb
WHERE firm_id='766abca2-7d26-42c1-b32e-baf7a55ea700' AND id='21bb495a-8a4b-469c-82ac-f001bad00002' AND revision=1;
