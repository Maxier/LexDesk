CREATE TABLE oa_project (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "type" text,
    "client" text,
    "scope" text,
    "lead" text,
    "reviewer" text,
    "members" text,
    "secret" text,
    "start" date,
    "due" date,
    "budget" numeric,
    "approvalId" text,
    "closed" date,
    "archiveId" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX oa_project_case ON oa_project(firm_id,case_id) WHERE case_id IS NOT NULL;

CREATE TABLE oa_project_stage (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "sequence" integer,
    "assignee" text,
    "due" date,
    "completed" date,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_stage_parent ON oa_project_stage(firm_id,"projectId");

CREATE TABLE oa_project_task (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "stageId" text,
    "assignee" text,
    "reviewer" text,
    "due" date,
    "priority" text,
    "content" text,
    "completed" date,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_task_parent ON oa_project_task(firm_id,"projectId");

CREATE TABLE oa_project_document (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "stageId" text,
    "category" text,
    "required" text,
    "version" integer,
    "currentVersion" text,
    "approvalId" text,
    "signedVersion" text,
    "recipient" text,
    "delivered" date,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_document_parent ON oa_project_document(firm_id,"projectId");

CREATE TABLE oa_project_document_version (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "docId" text,
    "version" integer,
    "edition" text,
    "note" text,
    "fileId" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_document_version_parent ON oa_project_document_version(firm_id,"projectId");

CREATE TABLE oa_project_note (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "category" text,
    "content" text,
    "contact" text,
    "due" date,
    "assignee" text,
    "newScope" text,
    "newDue" date,
    "newBudget" numeric,
    "approvalId" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_note_parent ON oa_project_note(firm_id,"projectId");

CREATE TABLE oa_project_time_entry (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "taskId" text,
    "worked" date,
    "hours" numeric,
    "content" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_time_entry_parent ON oa_project_time_entry(firm_id,"projectId");

CREATE TABLE oa_project_archive (
    firm_id uuid NOT NULL, id text NOT NULL, title text NOT NULL, status text NOT NULL,
    owner_id text, team_id text, case_id text, record_date date NOT NULL, extra_fields jsonb NOT NULL DEFAULT '{}',
    "projectId" text NOT NULL,
    "location" text,
    "handover" text,
    "note" text,
    "manifest" text,
    PRIMARY KEY(firm_id,id),
    FOREIGN KEY(firm_id,id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,"projectId") REFERENCES oa_project(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_project_archive_parent ON oa_project_archive(firm_id,"projectId");
CREATE UNIQUE INDEX oa_project_version_seq ON oa_project_document_version(firm_id,"docId",version);
CREATE UNIQUE INDEX oa_project_archive_once ON oa_project_archive(firm_id,"projectId");
ALTER TABLE oa_project_document_version ADD FOREIGN KEY(firm_id,"docId") REFERENCES oa_project_document(firm_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_project_time_entry ADD CHECK (hours > 0 AND hours <= 24);
ALTER TABLE oa_project_task ADD FOREIGN KEY(firm_id,"stageId") REFERENCES oa_project_stage(firm_id,id) DEFERRABLE INITIALLY DEFERRED;

DO $$
DECLARE mapping text := rtrim(pg_get_viewdef('oa_ledger_mapping'::regclass), E'; \n\r');
    documents text := rtrim(pg_get_viewdef('oa_domain_document'::regclass), E'; \n\r');
    spec record;
BEGIN
    FOR spec IN SELECT * FROM (VALUES
        ('projects','oa_project',ARRAY['type','client','scope','lead','reviewer','members','secret','start','due','budget','approvalId','closed','archiveId']),
        ('projectStages','oa_project_stage',ARRAY['projectId','sequence','assignee','due','completed']),
        ('projectWork','oa_project_task',ARRAY['projectId','stageId','assignee','reviewer','due','priority','content','completed']),
        ('projectDocs','oa_project_document',ARRAY['projectId','stageId','category','required','version','currentVersion','approvalId','signedVersion','recipient','delivered']),
        ('projectVersions','oa_project_document_version',ARRAY['projectId','docId','version','edition','note','fileId']),
        ('projectNotes','oa_project_note',ARRAY['projectId','category','content','contact','due','assignee','newScope','newDue','newBudget','approvalId']),
        ('projectTimes','oa_project_time_entry',ARRAY['projectId','taskId','worked','hours','content']),
        ('projectArchives','oa_project_archive',ARRAY['projectId','location','handover','note','manifest'])
    ) AS t(kind,relation_name,fields) LOOP
        mapping := mapping || format(' UNION ALL SELECT %L,%L,%L::text[]',spec.kind,spec.relation_name,spec.fields);
        documents := documents || format(' UNION ALL SELECT firm_id,id,%L,title,status,owner_id,team_id,case_id,record_date,
            extra_fields || coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each_text(to_jsonb(t)) e(k,v) WHERE k=ANY(%L::text[]) AND v IS NOT NULL),''{}''::jsonb) FROM %I t',spec.kind,spec.fields,spec.relation_name);
    END LOOP;
    EXECUTE 'CREATE OR REPLACE VIEW oa_ledger_mapping AS ' || mapping;
    EXECUTE 'CREATE OR REPLACE VIEW oa_domain_document AS ' || documents;
END $$;

ALTER TABLE wf_business_binding DROP CONSTRAINT wf_business_binding_business_check,
    ADD CHECK(business IN ('受案','开函','用章','开票','退押','归档','报销','借阅','日常申请','项目审批') OR business ~ '^custom:[0-9a-f-]{36}$');

WITH granted AS (
    UPDATE oa_business_role SET menus=menus || '、projects、projectTasks、projectStats',
        "pageOps"=CASE WHEN "pageOps" ? 'cases' THEN "pageOps" || jsonb_build_object(
            'projects',"pageOps"->'cases','projectTasks',"pageOps"->'cases','projectStats',"pageOps"->'cases') ELSE "pageOps" END
    WHERE id IN ('director','lawyer','lead','reviewer','assistant')
      AND 'cases'=ANY(string_to_array(menus,'、')) AND NOT ('projects'=ANY(string_to_array(menus,'、')))
    RETURNING firm_id
) UPDATE oa_workspace SET revision=revision+1 WHERE firm_id IN (SELECT firm_id FROM granted);
