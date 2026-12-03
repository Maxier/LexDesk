CREATE TABLE oa_import_batch (
    id uuid PRIMARY KEY,
    firm_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    file_name text NOT NULL,
    file_hash text NOT NULL,
    source_file bytea NOT NULL CHECK(octet_length(source_file) BETWEEN 1 AND 5242880),
    created_at timestamptz NOT NULL DEFAULT now(),
    committed_at timestamptz,
    UNIQUE(firm_id, id),
    FOREIGN KEY(firm_id,actor_id) REFERENCES app_user(firm_id,id)
);
CREATE TABLE oa_import_batch_row (
    firm_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    row_no integer NOT NULL CHECK (row_no BETWEEN 2 AND 501),
    entry_type text NOT NULL,
    original_no text NOT NULL,
    title text NOT NULL,
    amount_text text NOT NULL,
    expected_text text NOT NULL,
    case_reference text NOT NULL,
    case_id text,
    note text NOT NULL,
    error text NOT NULL,
    record_id text,
    PRIMARY KEY(firm_id,batch_id,row_no),
    FOREIGN KEY(firm_id,batch_id) REFERENCES oa_import_batch(firm_id,id),
    FOREIGN KEY(firm_id,record_id) REFERENCES oa_historical_entry(firm_id,id)
);
CREATE INDEX oa_import_batch_owner ON oa_import_batch(firm_id,actor_id,created_at DESC);
