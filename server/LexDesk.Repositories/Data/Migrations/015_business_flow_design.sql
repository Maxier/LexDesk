ALTER TABLE wf_release ADD COLUMN business text NOT NULL DEFAULT '受案';
ALTER TABLE wf_intake_command RENAME COLUMN case_id TO source_id;
ALTER TABLE wf_intake_instance RENAME COLUMN case_id TO source_id;
CREATE UNIQUE INDEX flow_source_template ON flow_template(firm_id,(graph->>'originId')) WHERE graph->>'originId' IS NOT NULL;

CREATE TABLE wf_business_binding(
    firm_id uuid NOT NULL, business text NOT NULL CHECK(business IN ('受案','开函','用章','开票','退押','归档','报销','借阅','日常申请')),
    team_key text NOT NULL, release_id bigint NOT NULL,
    PRIMARY KEY(firm_id,business,team_key), FOREIGN KEY(firm_id,release_id) REFERENCES wf_release(firm_id,id)
);
INSERT INTO wf_business_binding SELECT firm_id,'受案','',release_id FROM wf_intake_binding;

CREATE VIEW wf_role_catalog AS
    SELECT firm_id,id,name,enabled,NULL::text AS business_key FROM firm_role WHERE deleted_at IS NULL
    UNION ALL SELECT firm_id,md5(firm_id::text||'/oa/'||id)::uuid,title||'（业务岗位）',status='启用',id
    FROM oa_business_role WHERE status<>'已删除'
    UNION ALL SELECT f.id,md5(f.id::text||'/oa/'||d.code)::uuid,d.title||'（业务岗位）',true,d.code
    FROM law_firm f CROSS JOIN (VALUES ('reviewer','受案审查员'),('admin','行政经办'),('finance','财务经办'),
      ('archivist','档案员'),('lead','团队负责人')) d(code,title)
    WHERE NOT EXISTS(SELECT FROM oa_business_role b WHERE b.firm_id=f.id AND b.id=d.code);
CREATE VIEW wf_business_members AS
    SELECT r.firm_id,r.id AS role_id,u.id AS user_id,r.business_key FROM wf_role_catalog r JOIN oa_business_role b ON b.firm_id=r.firm_id AND b.id=r.business_key
    JOIN app_user u ON u.firm_id=b.firm_id WHERE r.enabled AND (u.id::text=ANY(string_to_array(b."assignedMembers",'、')) OR EXISTS
      (SELECT 1 FROM role_member m JOIN firm_role fr ON fr.id=m.role_id WHERE m.user_id=u.id AND fr.enabled AND fr.deleted_at IS NULL
       AND (fr.permissions ? ('oa.'||b.id) OR (b.id='system' AND fr.permissions ? 'roles.manage'))));

CREATE VIEW wf_role_users AS
    SELECT m.firm_id,m.role_id,m.user_id FROM role_member m JOIN wf_role_catalog r ON r.id=m.role_id AND r.enabled
    UNION SELECT bm.firm_id,bm.role_id,bm.user_id FROM wf_business_members bm
    WHERE EXISTS(SELECT FROM wf_business_members peer JOIN oa_business_role b ON b.firm_id=peer.firm_id AND b.id=peer.business_key
      WHERE peer.user_id=bm.user_id AND peer.firm_id=bm.firm_id AND 'pending'=ANY(string_to_array(b.menus,'、'))
      AND '审批'=ANY(string_to_array(b.actions,'、')) AND (b."pageOps"->'pending' IS NULL OR b."pageOps"->'pending' ? '审批'));

CREATE TABLE wf_node_business_role(
    release_id bigint NOT NULL,node_id text NOT NULL, role_id uuid NOT NULL,
    PRIMARY KEY(release_id,node_id,role_id), FOREIGN KEY(release_id,node_id) REFERENCES wf_node
);
CREATE FUNCTION wf_activate(f uuid,t uuid,v integer) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE rel bigint; g jsonb; biz text; team_key_value text;
BEGIN
  SELECT graph INTO STRICT g FROM flow_version WHERE firm_id=f AND flow_id=t AND version=v;
  biz:=coalesce(g->>'business','受案');
  INSERT INTO wf_release(firm_id,flow_id,version,business) VALUES(f,t,v,biz) RETURNING id INTO rel;
  INSERT INTO wf_node SELECT rel,n->>'id',n FROM jsonb_array_elements(g->'nodes') n;
  INSERT INTO wf_edge SELECT rel,e->>'source',coalesce(e->>'branch',''),e->>'target' FROM jsonb_array_elements(g->'edges') e;
  WITH picked AS (SELECT n.node_id,r.id,r.business_key FROM wf_node n
     CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(n.properties->'roleIds')='array' THEN n.properties->'roleIds'
     WHEN n.properties->>'roleId' IS NOT NULL THEN jsonb_build_array(n.properties->'roleId') ELSE '[]'::jsonb END) x
     JOIN wf_role_catalog r ON r.id=x::uuid AND r.firm_id=f WHERE n.release_id=rel AND n.properties->>'kind'='approval'),
  firm_links AS (INSERT INTO wf_node_role SELECT DISTINCT rel,node_id,id FROM picked WHERE business_key IS NULL)
  INSERT INTO wf_node_business_role SELECT DISTINCT rel,node_id,id FROM picked WHERE business_key IS NOT NULL;
  DELETE FROM wf_business_binding b USING wf_release r WHERE b.release_id=r.id AND r.flow_id=t AND b.firm_id=f;
  FOREACH team_key_value IN ARRAY CASE WHEN coalesce(g->>'teams','')='' THEN ARRAY[''] ELSE string_to_array(g->>'teams','、') END LOOP
    IF team_key_value<>'' AND NOT EXISTS(SELECT FROM team WHERE firm_id=f AND id::text=team_key_value) THEN RAISE EXCEPTION '无效的团队范围'; END IF;
    INSERT INTO wf_business_binding VALUES(f,biz,team_key_value,rel)
    ON CONFLICT(firm_id,business,team_key) DO UPDATE SET release_id=excluded.release_id;
  END LOOP;
  IF biz='受案' THEN
    INSERT INTO wf_intake_binding VALUES(f,rel) ON CONFLICT(firm_id) DO UPDATE SET release_id=excluded.release_id;
  END IF;
  RETURN rel;
END $$;
CREATE OR REPLACE FUNCTION wf_bind_intake(f uuid,t uuid,v integer) RETURNS bigint LANGUAGE sql AS $$ SELECT wf_activate(f,t,v) $$;

CREATE FUNCTION wf_node_users(f uuid,rel bigint,node text,owner_id text,applicant text,lawyer text,team_key text)
RETURNS TABLE(id uuid,display_name text) LANGUAGE sql STABLE AS $$
  WITH links AS (
    SELECT role_id,false AS backup FROM wf_node_role WHERE release_id=rel AND node_id=node
    UNION SELECT role_id,false FROM wf_node_business_role WHERE release_id=rel AND node_id=node
    UNION SELECT (properties->>'fallbackRoleId')::uuid,true FROM wf_node WHERE release_id=rel AND node_id=node AND properties->>'fallbackRoleId' IS NOT NULL
  ), eligible AS (
    SELECT u.id,u.display_name,l.backup FROM links l JOIN wf_role_users m ON m.role_id=l.role_id AND m.firm_id=f
    JOIN app_user u ON u.id=m.user_id AND u.enabled AND u.deleted_at IS NULL
    JOIN wf_node n ON n.release_id=rel AND n.node_id=node
    WHERE u.id::text NOT IN(owner_id,applicant,lawyer)
      AND (coalesce(n.properties->>'candidateScope','firm')<>'team' OR EXISTS
        (SELECT FROM team_member tm WHERE tm.firm_id=f AND tm.user_id=u.id AND tm.team_id::text=team_key))
  ) SELECT DISTINCT e.id,e.display_name FROM eligible e WHERE NOT e.backup OR NOT EXISTS(SELECT FROM eligible p WHERE NOT p.backup)
$$;
CREATE OR REPLACE FUNCTION wf_pending_users(tenant uuid,instance text) RETURNS TABLE(id uuid,display_name text)
LANGUAGE sql STABLE AS $$
  SELECT u.id,u.display_name FROM wf_intake_instance i JOIN oa_workspace_record c ON c.firm_id=i.firm_id AND c.id=i.source_id
  JOIN oa_approval_task t ON t.firm_id=i.firm_id AND t.id=i.task_id CROSS JOIN LATERAL wf_node_users(tenant,i.release_id,i.node_id,
    coalesce(c.body->>'owner',''),coalesce(t.owner_id,''),coalesce(c.body->'data'->>'lawyer',''),coalesce(t.team_id,'')) u
  WHERE i.firm_id=tenant AND i.instance_id=instance AND i.ended_at IS NULL AND u.id=ANY(i.candidate_ids)
$$;
CREATE VIEW wf_approval_current AS SELECT i.firm_id,r.business,i.source_id,c.body->>'title' AS title,i.instance_id,r.version,
  coalesce(n.properties->>'label',i.state) AS current_node,i.state,
  ARRAY(SELECT p.display_name FROM wf_pending_users(i.firm_id,i.instance_id) p ORDER BY p.display_name) AS pending_people
  FROM wf_intake_instance i JOIN wf_release r ON r.id=i.release_id JOIN oa_workspace_record c ON c.firm_id=i.firm_id AND c.id=i.source_id
  LEFT JOIN wf_node n ON n.release_id=i.release_id AND n.node_id=i.node_id;
CREATE VIEW wf_approval_history AS SELECT i.firm_id,r.business,i.source_id,i.instance_id,r.version,a.node_name,a.actor_name,a.action,a.note,a.recorded_at,a.engine_task
  FROM wf_intake_action a JOIN wf_intake_instance i USING(instance_id) JOIN wf_release r ON r.id=i.release_id;
CREATE VIEW wf_approval_path AS SELECT i.firm_id,r.business,i.source_id,i.instance_id,s.* FROM wf_intake_instance i JOIN wf_release r ON r.id=i.release_id
  CROSS JOIN LATERAL wf_intake_steps(i.firm_id,i.instance_id) s;
CREATE OR REPLACE VIEW wf_intake_history AS SELECT firm_id,source_id AS case_id,instance_id,version,node_name,actor_name,action,note,recorded_at,engine_task FROM wf_approval_history WHERE business='受案';
CREATE OR REPLACE VIEW wf_intake_path AS SELECT i.firm_id,i.source_id AS case_id,i.instance_id,s.* FROM wf_intake_instance i JOIN wf_release r ON r.id=i.release_id
  CROSS JOIN LATERAL wf_intake_steps(i.firm_id,i.instance_id) s WHERE r.business='受案';
CREATE OR REPLACE VIEW wf_intake_current AS SELECT a.firm_id,a.source_id AS case_id,a.title AS case_title,a.version,a.instance_id,i.current_task,
  a.current_node,a.state,a.pending_people FROM wf_approval_current a JOIN wf_intake_instance i USING(instance_id) WHERE a.business='受案';
