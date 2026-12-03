-- Published diagrams are immutable. Binding is per firm and changes only on explicit publication.
CREATE TABLE wf_release (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    firm_id uuid NOT NULL, flow_id uuid NOT NULL, version integer NOT NULL,
    definition_id text UNIQUE, deployed_at timestamptz,
    UNIQUE(firm_id,id), UNIQUE(flow_id,version),
    FOREIGN KEY(firm_id,flow_id) REFERENCES flow_template(firm_id,id),
    FOREIGN KEY(flow_id,version) REFERENCES flow_version(flow_id,version)
);
CREATE TABLE wf_intake_binding (
    firm_id uuid PRIMARY KEY, release_id bigint NOT NULL,
    FOREIGN KEY(firm_id,release_id) REFERENCES wf_release(firm_id,id)
);
CREATE TABLE wf_node (
    release_id bigint REFERENCES wf_release, node_id text, properties jsonb NOT NULL,
    PRIMARY KEY(release_id,node_id)
);
CREATE TABLE wf_edge (
    release_id bigint, source text, branch text, target text NOT NULL,
    PRIMARY KEY(release_id,source,branch),
    FOREIGN KEY(release_id,source) REFERENCES wf_node,
    FOREIGN KEY(release_id,target) REFERENCES wf_node
);
CREATE TABLE wf_node_role (
    release_id bigint, node_id text, role_id uuid REFERENCES firm_role,
    PRIMARY KEY(release_id,node_id,role_id),
    FOREIGN KEY(release_id,node_id) REFERENCES wf_node
);
CREATE FUNCTION wf_bind_intake(f uuid, t uuid, v integer) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE rel bigint; graph_data jsonb;
BEGIN
    SELECT graph INTO STRICT graph_data FROM flow_version WHERE firm_id=f AND flow_id=t AND version=v;
    INSERT INTO wf_release(firm_id,flow_id,version) VALUES(f,t,v) RETURNING id INTO rel;
    INSERT INTO wf_node SELECT rel,n->>'id',n FROM jsonb_array_elements(graph_data->'nodes') n;
    INSERT INTO wf_edge SELECT rel,e->>'source',coalesce(e->>'branch',''),e->>'target' FROM jsonb_array_elements(graph_data->'edges') e;
    INSERT INTO wf_node_role SELECT rel,node_id,role::uuid FROM wf_node
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(properties->'roleIds')='array'
        AND properties->'roleIds' <> '[]'::jsonb THEN properties->'roleIds'
        WHEN properties->>'roleId' IS NOT NULL THEN jsonb_build_array(properties->'roleId') ELSE '[]'::jsonb END) role
      WHERE release_id=rel AND properties->>'kind'='approval';
    INSERT INTO wf_intake_binding VALUES(f,rel) ON CONFLICT(firm_id) DO UPDATE SET release_id=excluded.release_id;
    RETURN rel;
END $$;

CREATE TABLE wf_intake_command (
    id uuid PRIMARY KEY, firm_id uuid NOT NULL, release_id bigint NOT NULL,
    case_id text NOT NULL, task_id text NOT NULL, actor_id uuid NOT NULL, action text NOT NULL,
    expected_task text NOT NULL, previous_case_status text NOT NULL, previous_task_status text NOT NULL,
    note text NOT NULL, disposition text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz, error text,
    FOREIGN KEY(firm_id,release_id) REFERENCES wf_release(firm_id,id),
    FOREIGN KEY(firm_id,actor_id) REFERENCES app_user(firm_id,id)
);
CREATE INDEX wf_intake_command_waiting ON wf_intake_command(created_at) WHERE finished_at IS NULL;
CREATE TABLE wf_intake_instance (
    instance_id text PRIMARY KEY, firm_id uuid NOT NULL, release_id bigint NOT NULL,
    case_id text NOT NULL, task_id text NOT NULL, current_task text, node_id text,
    state text NOT NULL, candidate_ids uuid[] NOT NULL DEFAULT '{}',
    started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
    FOREIGN KEY(firm_id,release_id) REFERENCES wf_release(firm_id,id),
    FOREIGN KEY(release_id,node_id) REFERENCES wf_node
);
CREATE UNIQUE INDEX wf_intake_one_active ON wf_intake_instance(firm_id,case_id) WHERE ended_at IS NULL;
CREATE TABLE wf_intake_action (
    command_id uuid PRIMARY KEY REFERENCES wf_intake_command, instance_id text NOT NULL REFERENCES wf_intake_instance,
    node_name text NOT NULL, engine_task text, actor_id uuid NOT NULL REFERENCES app_user,
    actor_name text NOT NULL, action text NOT NULL, note text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE VIEW wf_intake_current AS SELECT i.firm_id,i.case_id,c.body->>'title' AS case_title,r.version,i.instance_id,i.current_task,
    coalesce(n.properties->>'label',i.state) AS current_node,i.state,
    ARRAY(SELECT u.display_name FROM app_user u WHERE u.id=ANY(i.candidate_ids) ORDER BY u.display_name) AS pending_people
    FROM wf_intake_instance i JOIN wf_release r ON r.id=i.release_id
    LEFT JOIN wf_node n ON n.release_id=i.release_id AND n.node_id=i.node_id
    JOIN oa_workspace_record c ON c.firm_id=i.firm_id AND c.id=i.case_id;
CREATE VIEW wf_intake_history AS SELECT i.firm_id,i.case_id,i.instance_id,r.version,a.node_name,a.actor_name,
    a.action,a.note,a.recorded_at,a.engine_task FROM wf_intake_action a JOIN wf_intake_instance i USING(instance_id)
    JOIN wf_release r ON r.id=i.release_id;
