-- Published editions and submitted form snapshots remain available for historical records.
UPDATE flow_template
SET graph = graph - 'formId' - 'formVersion', revision = revision + 1
WHERE coalesce(graph->>'business', '受案') = '受案' AND graph->>'formId' IS NOT NULL;

UPDATE oa_workspace SET revision = revision + 1;
