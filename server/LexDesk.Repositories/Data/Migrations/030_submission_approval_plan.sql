ALTER TABLE wf_intake_command ADD COLUMN submission_plan jsonb;

-- A returned application keeps the published version of its previous instance.
CREATE FUNCTION wf_submission_release(tenant uuid, task_key text, business_key text, team text, pinned text)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT release_id FROM wf_intake_instance WHERE firm_id=tenant AND task_id=task_key
     ORDER BY started_at DESC LIMIT 1),
    (SELECT release_id FROM (
       SELECT release_id FROM wf_current_business_binding
       WHERE firm_id=tenant AND business=business_key AND team_key IN ('',team)
       ORDER BY (team_key<>'') DESC LIMIT 1
     ) binding WHERE pinned='' OR release_id::text=pinned))
$$;
