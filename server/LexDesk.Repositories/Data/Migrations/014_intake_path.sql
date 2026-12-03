-- Flowable owns its tables and creates them on its first startup.
-- Defer resolution until a stored instance is read, including on a fresh database.
CREATE FUNCTION wf_intake_steps(tenant uuid, instance text)
RETURNS TABLE(seq bigint, node_name text, node_type text, started_at timestamp, finished_at timestamp)
LANGUAGE plpgsql STABLE AS $$
BEGIN
    RETURN QUERY SELECT row_number() OVER (ORDER BY a.start_time_, a.transaction_order_, a.id_),
        a.act_name_::text,a.act_type_::text,a.start_time_,a.end_time_
        FROM act_hi_actinst a WHERE a.tenant_id_=tenant::text AND a.proc_inst_id_=instance
        AND a.act_name_ IS NOT NULL AND a.act_type_ <> 'sequenceFlow';
END $$;
CREATE FUNCTION wf_pending_users(tenant uuid, instance text) RETURNS TABLE(id uuid,display_name text)
LANGUAGE sql STABLE AS $$
    SELECT DISTINCT u.id,u.display_name FROM wf_intake_instance i JOIN oa_case c ON c.id=i.case_id AND c.firm_id=i.firm_id
    JOIN wf_node n ON n.release_id=i.release_id AND n.node_id=i.node_id
    JOIN wf_node_role nr ON (nr.release_id,nr.node_id)=(n.release_id,n.node_id)
    JOIN firm_role r ON r.id=nr.role_id AND r.firm_id=i.firm_id AND r.enabled AND r.deleted_at IS NULL
    JOIN role_member m ON m.role_id=r.id AND m.firm_id=i.firm_id
    JOIN app_user u ON u.id=m.user_id AND u.id=ANY(i.candidate_ids) AND u.enabled AND u.deleted_at IS NULL
    WHERE i.firm_id=tenant AND i.instance_id=instance AND i.ended_at IS NULL
    AND (coalesce(n.properties->>'candidateScope','firm') <> 'team' OR EXISTS (
        SELECT 1 FROM team_member tm WHERE tm.team_id::text=c.team_id AND tm.user_id=u.id AND tm.firm_id=tenant))
$$;
CREATE OR REPLACE VIEW wf_intake_current AS SELECT i.firm_id,i.case_id,c.body->>'title' AS case_title,r.version,i.instance_id,i.current_task,
    coalesce(n.properties->>'label',i.state) AS current_node,i.state,
    ARRAY(SELECT u.display_name FROM wf_pending_users(i.firm_id,i.instance_id) u ORDER BY u.display_name) AS pending_people
    FROM wf_intake_instance i JOIN wf_release r ON r.id=i.release_id
    LEFT JOIN wf_node n ON n.release_id=i.release_id AND n.node_id=i.node_id
    JOIN oa_workspace_record c ON c.firm_id=i.firm_id AND c.id=i.case_id;
CREATE VIEW wf_intake_path AS
    SELECT i.firm_id,i.case_id,i.instance_id,s.* FROM wf_intake_instance i
    CROSS JOIN LATERAL wf_intake_steps(i.firm_id,i.instance_id) s;
