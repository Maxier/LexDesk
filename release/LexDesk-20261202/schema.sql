CREATE TABLE wf_form (
  firm_id uuid NOT NULL, id uuid NOT NULL, name text NOT NULL, fields jsonb NOT NULL, layout jsonb,
  revision integer NOT NULL DEFAULT 1, published integer NOT NULL DEFAULT 0,
  dirty boolean NOT NULL DEFAULT true, deleted_at timestamptz, deleted_by uuid, PRIMARY KEY(firm_id,id)
);
CREATE TABLE wf_form_version (
  firm_id uuid NOT NULL, form_id uuid NOT NULL, version integer NOT NULL, name text NOT NULL,
  fields jsonb NOT NULL, layout jsonb, published_by uuid NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(firm_id,form_id,version), FOREIGN KEY(firm_id,form_id) REFERENCES wf_form
);
CREATE TABLE form_command (
  firm_id uuid NOT NULL, form_id uuid NOT NULL, revision integer NOT NULL, request jsonb NOT NULL,
  result jsonb NOT NULL, PRIMARY KEY(firm_id,form_id,revision)
);
