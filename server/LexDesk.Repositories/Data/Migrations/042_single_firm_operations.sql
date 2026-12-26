-- Concurrent writes guard only the records being persisted, including writes
-- from the engine. No client-side workspace token is required.
ALTER TABLE oa_record ADD COLUMN last_write xid8;
ALTER FUNCTION oa_write_record(uuid,jsonb) RENAME TO oa_write_document;
CREATE FUNCTION oa_write_record(tenant uuid,doc jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM oa_write_document(tenant,doc);
  UPDATE oa_record SET last_write=pg_current_xact_id() WHERE firm_id=tenant AND id=doc->>'id';
END $$;

CREATE TABLE oa_personal_read (
  firm_id uuid NOT NULL, actor uuid NOT NULL, message_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(firm_id,actor,message_id),
  FOREIGN KEY(firm_id,actor) REFERENCES app_user(firm_id,id)
);

-- Roll out with the API and intake worker stopped. All existing pending items remain eligible.
ALTER TABLE wf_intake_command
    ADD COLUMN attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN retry_at timestamptz,
    ADD COLUMN suspended_at timestamptz,
    ADD COLUMN last_failure text;

CREATE INDEX wf_intake_pending_task ON wf_intake_command(firm_id,task_id,created_at,id)
    WHERE finished_at IS NULL;

CREATE TABLE wf_worker_health (
    worker text PRIMARY KEY,
    heartbeat timestamptz NOT NULL,
    last_success timestamptz
);

-- Keep numbers already issued (including voided records). The series row is
-- locked only while assigning a number for this category and year.
CREATE TABLE oa_number_series (
    firm_id uuid NOT NULL REFERENCES law_firm,
    category text NOT NULL,
    number_year int NOT NULL,
    last_number bigint NOT NULL,
    PRIMARY KEY (firm_id,category,number_year)
);
CREATE FUNCTION oa_next_number(f uuid, category_name text, yr int, prefix text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  IF category_name NOT IN ('case','archive') OR nullif(btrim(prefix),'') IS NULL THEN
    RAISE EXCEPTION 'Invalid numbering series';
  END IF;
  IF category_name='case' THEN
    SELECT coalesce(max(substring("caseNo" from '字第([0-9]{1,12})号$')::bigint),0) INTO n
    FROM oa_case WHERE firm_id=f AND starts_with("caseNo",'（'||yr||'）');
  ELSE
    SELECT coalesce(max(substring("archiveNo" from '-([0-9]{1,12})$')::bigint),0) INTO n
    FROM oa_archive_request WHERE firm_id=f AND starts_with("archiveNo",prefix||'-'||yr||'-');
  END IF;
  INSERT INTO oa_number_series VALUES(f,category_name,yr,n+1)
    ON CONFLICT(firm_id,category,number_year)
    DO UPDATE SET last_number=greatest(oa_number_series.last_number+1,excluded.last_number)
    RETURNING last_number INTO n;
  RETURN n;
END $$;

CREATE INDEX oa_clients_ledger_page ON oa_client(firm_id,record_date DESC,id DESC) WHERE status<>'已删除';
CREATE INDEX oa_clients_owner_page ON oa_client(firm_id,owner_id,record_date DESC,id DESC) WHERE status<>'已删除';
