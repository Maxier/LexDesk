-- One row per source document, including business-specific documents with a bound form.
CREATE VIEW oa_form_submission AS
SELECT s.firm_id, s.id AS document_id, s.kind, s.title, s.status, s.owner_id, s.record_date,
       (s.payload #>> '{definition,formId}')::uuid AS form_id,
       (s.payload #>> '{definition,formVersion}')::integer AS form_version,
       s.payload #>> '{definition,formName}' AS form_name,
       s.payload #> '{definition,fields}' AS fields, s.payload->'answers' AS answers
FROM (
    SELECT firm_id, id, 'applications'::text AS kind, title, status, owner_id, record_date, snapshot AS payload
    FROM oa_form_application
    UNION ALL
    SELECT firm_id, id, kind, title, status, owner_id, record_date,
           NULLIF(data->>'applicationForm', '')::jsonb AS payload
    FROM oa_domain_document
    WHERE kind NOT IN ('applications','tasks') AND data ? 'applicationForm'
) s
WHERE jsonb_typeof(s.payload->'answers') = 'object';
