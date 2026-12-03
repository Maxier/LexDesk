ALTER TABLE wf_intake_command ADD COLUMN reassign_to uuid, ADD COLUMN reassign_from uuid;

-- Keep the original pending seats separate from the people who are eligible today.
CREATE FUNCTION wf_reassignment_options(tenant uuid, instance text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'assignmentMode',coalesce(n.properties->>'approvalMode','any'),
    'pendingSeats',array_to_string(i.candidate_ids,'、'),
    'replacementUsers',coalesce((
      SELECT string_agg(u.id::text,'、' ORDER BY u.id)
      FROM wf_node_users(tenant,i.release_id,i.node_id,coalesce(c.body->>'owner',''),
        coalesce(t.owner_id,''),coalesce(c.body->'data'->>'lawyer',''),coalesce(t.team_id,'')) u
      WHERE NOT EXISTS(SELECT FROM wf_intake_action a WHERE a.instance_id=i.instance_id
        AND a.engine_task=i.current_task AND a.action='通过' AND a.actor_id=u.id)
    ),''))
  FROM wf_intake_instance i JOIN wf_node n ON n.release_id=i.release_id AND n.node_id=i.node_id
  JOIN oa_workspace_record c ON c.firm_id=i.firm_id AND c.id=i.source_id
  JOIN oa_approval_task t ON t.firm_id=i.firm_id AND t.id=i.task_id
  WHERE i.firm_id=tenant AND i.instance_id=instance AND i.ended_at IS NULL
$$;
