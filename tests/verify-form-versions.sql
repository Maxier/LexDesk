DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM oa_form_application a JOIN wf_release r ON (r.firm_id,r.id)=(a.firm_id,a."releaseId")
      JOIN wf_bound_form_version f ON (f.firm_id,f.form_id,f.version)=(r.firm_id,r.form_id,r.form_version)
      JOIN wf_approval_history h ON h.firm_id=a.firm_id AND h.source_id=a.id
    WHERE a.title='设备更新申请' AND a.status='已通过' AND a."formVersion"=1 AND r.version=1
      AND f.layout = a.snapshot->'definition'->'layout'
      AND f.layout #>> '{0,columns,0,items,0}' = 'reason'
      AND h.action='通过' AND h.node_name='采购复核' AND a.snapshot->'answers'->>'reason'='更换两台设备'
      AND EXISTS (SELECT FROM wf_release v WHERE v.firm_id=r.firm_id AND v.flow_id=r.flow_id AND v.version=2 AND v.form_version=2)
  ) THEN RAISE EXCEPTION 'Missing published form, immutable workflow binding or persisted approval evidence'; END IF;
  IF NOT EXISTS (SELECT FROM oa_form_submission WHERE kind='applications' AND title='设备更新申请'
      AND form_version=1 AND answers->>'reason'='更换两台设备')
  THEN RAISE EXCEPTION 'Missing submitted form values or version'; END IF;
  IF NOT EXISTS (SELECT FROM oa_office_request o
      JOIN wf_intake_instance i ON i.firm_id=o.firm_id AND i.source_id=o.id
      JOIN wf_release r ON r.firm_id=i.firm_id AND r.id=i.release_id
      WHERE o.title='系统内置外勤' AND r.business='日常申请' AND r.form_id IS NULL
      AND NOT (o.extra_fields ? 'applicationForm'))
  THEN RAISE EXCEPTION 'Missing office workflow with its system form'; END IF;
  IF NOT EXISTS (SELECT FROM wf_approval_history h JOIN wf_approval_history done
      ON done.instance_id=h.instance_id AND done.engine_task=h.engine_task
      WHERE h.action='改派' AND h.note LIKE '%替班律师%原经办人调岗%' AND done.action='通过' AND done.actor_name='替班律师')
  THEN RAISE EXCEPTION 'Reassignment did not preserve the task and its approval trail'; END IF;
  IF NOT EXISTS (SELECT FROM oa_case c
      JOIN wf_intake_instance i ON i.firm_id=c.firm_id AND i.source_id=c.id
      JOIN wf_release r ON r.firm_id=i.firm_id AND r.id=i.release_id
      WHERE c.title='专用受案台账核验' AND c.amount=2420.55 AND r.business='受案'
      AND r.form_id IS NULL AND NOT (c.extra_fields ? 'applicationForm'))
  THEN RAISE EXCEPTION 'Missing dedicated intake or its workflow instance'; END IF;
END $$;
