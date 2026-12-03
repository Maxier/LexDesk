-- Keep each party's filing name and link only unambiguous historical matches.
WITH names AS (
  SELECT firm_id,title,min(id) AS client_id FROM oa_client
  WHERE status <> '已删除' GROUP BY firm_id,title HAVING count(*)=1
), parties AS (
  SELECT p.firm_id,p.case_id,p.party_role,
    jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',p.name,'id',n.client_id)) ORDER BY p.position) AS links
  FROM oa_case_party p LEFT JOIN names n ON n.firm_id=p.firm_id AND n.title=p.name
  GROUP BY p.firm_id,p.case_id,p.party_role
), snapshots AS (
  SELECT firm_id,case_id,jsonb_object_agg(party_role || 'Links',to_jsonb(links::text)) AS fields
  FROM parties GROUP BY firm_id,case_id
)
UPDATE oa_case c SET extra_fields = snapshots.fields || c.extra_fields
FROM snapshots WHERE c.firm_id=snapshots.firm_id AND c.id=snapshots.case_id;

-- Contracts and projects historically accepted free-text clients, including joint clients.
DO $$
DECLARE ledger text;
BEGIN
  FOREACH ledger IN ARRAY ARRAY['oa_contract_installment','oa_project'] LOOP
    EXECUTE format($sql$
      WITH names AS (
        SELECT firm_id,title,min(id) AS id FROM oa_client WHERE status<>'已删除'
        GROUP BY firm_id,title HAVING count(*)=1
      ), links AS (
        SELECT r.firm_id,r.id,jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',p.name,'id',n.id)) ORDER BY p.pos) AS parties
        FROM %1$I r CROSS JOIN LATERAL unnest(string_to_array(r.client,'、')) WITH ORDINALITY p(name,pos)
        LEFT JOIN names n ON n.firm_id=r.firm_id AND n.title=p.name GROUP BY r.firm_id,r.id
      )
      UPDATE %1$I r SET extra_fields=jsonb_build_object('clientLinks',l.parties::text) || r.extra_fields
      FROM links l WHERE (r.firm_id,r.id)=(l.firm_id,l.id)
    $sql$,ledger);
  END LOOP;
END $$;

CREATE INDEX oa_office_type_day ON oa_office_request(firm_id,type,day) WHERE status <> '已删除';
CREATE INDEX oa_distribution_source ON oa_income_distribution(firm_id,(extra_fields->>'receiptId'),(extra_fields->>'contractId')) WHERE status <> '已删除';
CREATE INDEX oa_refund_fund ON oa_deposit_refund(firm_id,case_id,(coalesce(extra_fields->>'depositType','公函押金'))) WHERE status <> '已删除';
