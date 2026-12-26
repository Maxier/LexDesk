-- All five ledgers share a namespace. A void, a soft delete, or reclassifying a
-- draft must not make its old number available again. The unique constraint,
-- not a workspace snapshot or a max()+1 in an application, decides ownership.
SET CONSTRAINTS ALL IMMEDIATE;
LOCK TABLE oa_case, oa_letter_request, oa_seal_request, oa_archive_request,
           oa_contract_opinion IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE oa_reserved_number (
    firm_id uuid NOT NULL REFERENCES law_firm,
    number text NOT NULL,
    record_id text NOT NULL,
    category text,
    CONSTRAINT oa_reserved_number_uq PRIMARY KEY (firm_id,number),
    UNIQUE (firm_id,record_id,category)
);

-- Previously separate tables could already have the same printed identifier.
-- Block that string for future use without rewriting anyone's existing document.
INSERT INTO oa_reserved_number(firm_id,number,record_id)
SELECT firm_id,number,id FROM (
    SELECT firm_id,id,"intakeNo" AS number FROM oa_case
    UNION ALL SELECT firm_id,id,"caseNo" FROM oa_case
    UNION ALL SELECT firm_id,id,"archiveNo" FROM oa_archive_request
    UNION ALL SELECT firm_id,id,extra_fields->>'letterNo' FROM oa_letter_request
    UNION ALL SELECT firm_id,id,"issuedNo" FROM oa_letter_request
    UNION ALL SELECT firm_id,id,"issuedNo" FROM oa_seal_request
    UNION ALL SELECT firm_id,id,extra_fields->>'issuedNo' FROM oa_contract_opinion
) old_numbers WHERE nullif(number,'') IS NOT NULL
ON CONFLICT DO NOTHING;

-- Keep the existing annual case, archive, intake and template-letter counters.
-- Opinions used their own counter. Ordinary letters, seals and certificates
-- previously selected a suffix by scanning both ledgers.
WITH previous AS (
    SELECT firm_id, 'opinion' AS category, issue_year AS yr, last_number AS n FROM oa_opinion_series
    UNION ALL
    SELECT firm_id, 'case', m[1]::integer,m[2]::bigint FROM oa_case
    CROSS JOIN LATERAL regexp_match("caseNo",'^（([0-9]{4})）.*字第([0-9]{1,12})号$') AS re(m)
    WHERE m IS NOT NULL AND "intakeNo" IS NULL
    UNION ALL
    SELECT firm_id, 'archive', m[1]::integer,m[2]::bigint FROM oa_archive_request
    CROSS JOIN LATERAL regexp_match("archiveNo",'-([0-9]{4})-([0-9]{1,12})$') AS re(m)
    WHERE m IS NOT NULL
    UNION ALL
    SELECT firm_id, CASE m[1] WHEN '介' THEN 'intro' WHEN '证' THEN 'proof' ELSE 'opinion' END,
           m[2]::integer,m[3]::bigint FROM oa_reserved_number
    CROSS JOIN LATERAL regexp_match(number,'^(介|证|审意)〔([0-9]{4})〕([0-9]{1,12})号$') AS re(m)
    WHERE m IS NOT NULL
    UNION ALL
    SELECT firm_id, 'ordinary:全所', m[1]::integer,m[2]::bigint FROM (
        SELECT firm_id,"issuedNo" AS number FROM oa_letter_request
        UNION ALL SELECT firm_id,"issuedNo" FROM oa_seal_request
    ) issued
    CROSS JOIN LATERAL regexp_match(number,'-([0-9]{4})-([0-9]{1,12})$') AS re(m)
    WHERE m IS NOT NULL
)
INSERT INTO oa_number_series(firm_id,category,number_year,last_number)
SELECT firm_id,category,yr,max(n) FROM previous GROUP BY firm_id,category,yr
ON CONFLICT(firm_id,category,number_year) DO UPDATE
    SET last_number=greatest(oa_number_series.last_number,excluded.last_number);

-- Imports supply a fixed identifier, as does the workflow engine after it has
-- reserved one in the same transaction. Reject a conflicting import; never
-- silently assign it a different number.
CREATE FUNCTION oa_claim_number(f uuid, printed text, target_id text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF nullif(printed,'') IS NULL THEN RETURN; END IF;
    INSERT INTO oa_reserved_number(firm_id,number,record_id) VALUES(f,printed,target_id)
        ON CONFLICT(firm_id,number) DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (SELECT FROM oa_reserved_number
        WHERE firm_id=f AND number=printed AND record_id=target_id) THEN
        RAISE EXCEPTION 'Number already assigned'
            USING ERRCODE='23505', CONSTRAINT='oa_reserved_number_uq';
    END IF;
END $$;

-- NULL params looks up the effective rule; an empty string is the original
-- prefix-only format pinned by a submission that predates configurable formats.
CREATE FUNCTION oa_issue_number(f uuid, category_name text, yr integer, fallback_prefix text,
                                params text, target_id text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    scope_name text;
    rule_type text;
    active_rule record;
    prefix text := btrim(fallback_prefix);
    code text := '';
    width integer := 4;
    first_serial bigint := 1;
    counter_year integer := yr;
    year_text text := yr::text;
    pattern text := '{律所前缀}-{年份}-{流水号}';
    before_serial text;
    after_serial text;
    spec jsonb;
    serial bigint;
    candidate text;
BEGIN
    IF nullif(target_id,'') IS NULL OR category_name IS NULL OR yr IS NULL OR yr NOT BETWEEN 1 AND 9999 THEN
        RAISE EXCEPTION 'Invalid numbering request' USING ERRCODE='23514';
    END IF;
    IF category_name IN ('intake:民代','intake:刑代','intake:行代') THEN
        rule_type := '案号';
        code := right(category_name,2);
        scope_name := CASE code WHEN '民代' THEN '民事受案' WHEN '刑代' THEN '刑事受案' ELSE '行政受案' END;
        pattern := '（{年份}）{律所前缀}{业务代字}字第{流水号}号';
        width := 3;
    ELSIF category_name IN ('letter:民','letter:刑') THEN
        rule_type := '函号';
        code := right(category_name,1);
        scope_name := code||'事公函';
        pattern := '{律所前缀}{业务代字}字（{年份}）第{流水号}号';
        width := 3;
    ELSIF category_name='case' THEN
        rule_type := '案号';
        scope_name := '全所';
        pattern := '（{年份}）{律所前缀}字第{流水号}号';
    ELSIF category_name='archive' THEN
        rule_type := '档号';
        scope_name := '全所';
    ELSIF starts_with(category_name,'ordinary:') THEN
        rule_type := '函号';
        scope_name := substr(category_name,10);
    ELSIF category_name IN ('intro','proof','opinion') THEN
        prefix := CASE category_name WHEN 'intro' THEN '介' WHEN 'proof' THEN '证' ELSE '审意' END;
        pattern := '{律所前缀}〔{年份}〕{流水号}号';
        params := '';
    ELSE
        RAISE EXCEPTION 'Unknown numbering series' USING ERRCODE='23514';
    END IF;

    IF params IS NULL THEN
        SELECT r.value, r.extra_fields->>'parameters' AS specification,
               coalesce(nullif(r.applies,''),'全所') AS scope
        INTO active_rule FROM oa_business_rule r
        WHERE r.firm_id=f AND r.type=rule_type AND r.status IN ('已生效','历史版本')
            AND r.effective <= (statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date
            AND (coalesce(nullif(r.applies,''),'全所')=scope_name OR
                 (starts_with(category_name,'ordinary:') AND coalesce(nullif(r.applies,''),'全所')='全所'))
        ORDER BY (coalesce(nullif(r.applies,''),'全所')=scope_name) DESC,
                 coalesce(r.version,0) DESC, r.id DESC LIMIT 1;
        IF FOUND THEN
            prefix := btrim(active_rule.value);
            params := active_rule.specification;
            IF starts_with(category_name,'ordinary:') THEN category_name := 'ordinary:'||active_rule.scope; END IF;
        END IF;
    END IF;

    -- Concurrent retries of the same source record reuse its number. Different
    -- records only contend on their own series row or a shared printed value.
    PERFORM pg_advisory_xact_lock(hashtextextended(f::text||':number:'||target_id,0));
    SELECT number INTO candidate FROM oa_reserved_number
        WHERE firm_id=f AND record_id=target_id AND category=category_name;
    IF FOUND THEN RETURN candidate; END IF;

    IF nullif(prefix,'') IS NULL THEN
        RAISE EXCEPTION 'Missing number prefix' USING ERRCODE='23514';
    END IF;
    IF nullif(btrim(params),'') IS NOT NULL THEN
        spec := params::jsonb;
        code := coalesce(spec->>'code','');
        width := (spec->>'width')::integer;
        first_serial := (spec->>'start')::bigint;
        pattern := spec->>'pattern';
        IF (width BETWEEN 1 AND 10 AND first_serial BETWEEN 1 AND 999999999
            AND spec->>'yearFormat' IN ('YYYY','YY') AND spec->>'reset' IN ('yearly','continuous')
            AND length(prefix)<=48 AND prefix !~ '[{}]'
            AND code COLLATE "C" ~ '^[一-鿿a-zA-Z0-9]{0,24}$'
            AND length(pattern)<=96 AND pattern=btrim(pattern)
            AND (prefix||pattern) !~ '[[:cntrl:]\\/:*?"<>|]'
            AND regexp_count(pattern,'\{流水号\}')=1 AND regexp_count(pattern,'\{律所前缀\}')=1
            AND regexp_count(pattern,'\{年份\}') BETWEEN CASE WHEN spec->>'reset'='yearly' THEN 1 ELSE 0 END AND 1
            AND regexp_count(pattern,'\{业务代字\}') BETWEEN CASE WHEN code='' THEN 0 ELSE 1 END AND 1
            AND regexp_replace(pattern,'\{(年份|律所前缀|业务代字|流水号)\}','','g') !~ '[{}]') IS NOT TRUE THEN
            RAISE EXCEPTION 'Invalid numbering format' USING ERRCODE='23514';
        END IF;
        IF spec->>'reset'='continuous' THEN counter_year := 0; END IF;
        IF spec->>'yearFormat'='YY' THEN year_text := right(year_text,2); END IF;
    END IF;
    -- Insert the legacy prefix last. Its literal contents are never tokens.
    pattern := replace(replace(pattern,'{年份}',year_text),'{业务代字}',code);
    before_serial := replace(split_part(pattern,'{流水号}',1),'{律所前缀}',prefix);
    after_serial := replace(split_part(pattern,'{流水号}',2),'{律所前缀}',prefix);

    INSERT INTO oa_number_series(firm_id,category,number_year,last_number)
        VALUES(f,category_name,counter_year,first_serial)
    ON CONFLICT(firm_id,category,number_year) DO UPDATE
        SET last_number=greatest(oa_number_series.last_number+1,excluded.last_number)
    RETURNING last_number INTO serial;
    LOOP
        candidate := before_serial||lpad(serial::text,greatest(width,length(serial::text)),'0')||after_serial;
        INSERT INTO oa_reserved_number(firm_id,number,record_id,category)
            VALUES(f,candidate,target_id,category_name)
            ON CONFLICT(firm_id,number) DO NOTHING;
        EXIT WHEN FOUND;
        serial := serial + 1;
    END LOOP;
    UPDATE oa_number_series SET last_number=serial
        WHERE firm_id=f AND category=category_name AND number_year=counter_year AND last_number<>serial;
    RETURN candidate;
END $$;

ALTER TABLE oa_case DROP CONSTRAINT oa_intake_number_format,
    ADD CONSTRAINT oa_intake_number_format CHECK ("intakeNo" IS NULL OR btrim("intakeNo")<>'');

CREATE OR REPLACE FUNCTION oa_assign_intake_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    code text;
    prefix text;
BEGIN
    NEW.extra_fields := NEW.extra_fields - 'intakeNo';
    NEW."intakeNo" := NULL;
    IF TG_OP='INSERT' THEN
        -- Existing rows are handled by the UPDATE side of oa_write_document's upsert.
        IF EXISTS (SELECT FROM oa_case WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN RETURN NEW; END IF;
    ELSE
        IF OLD."caseNo" IS NOT NULL THEN
            NEW."caseNo" := OLD."caseNo";
            NEW."intakeNo" := OLD."intakeNo";
            RETURN NEW;
        END IF;
        IF OLD."intakeNo" IS NOT NULL THEN
            IF NEW."caseNo" IS NOT NULL AND NEW."caseNo"<>OLD."intakeNo" THEN
                RAISE EXCEPTION 'Issued case number must match its intake number' USING ERRCODE='23514';
            END IF;
            IF OLD.type IS NOT DISTINCT FROM NEW.type OR NEW."caseNo" IS NOT NULL THEN
                NEW."intakeNo" := OLD."intakeNo";
                RETURN NEW;
            END IF;
            -- A draft changing its case type needs a new number, even if the
            -- user later reverts the change. Retain the old reservation.
            UPDATE oa_reserved_number SET category=NULL WHERE firm_id=OLD.firm_id
                AND number=OLD."intakeNo" AND record_id=OLD.id;
        END IF;
    END IF;
    IF NEW."caseNo" IS NOT NULL THEN
        PERFORM oa_claim_number(NEW.firm_id,NEW."caseNo",NEW.id);
        RETURN NEW;
    END IF;
    IF NEW."importId" IS NOT NULL OR NEW."oldNo" IS NOT NULL THEN RETURN NEW; END IF;
    code := CASE NEW.type WHEN '民事' THEN '民代' WHEN '刑事' THEN '刑代' WHEN '行政' THEN '行代' END;
    IF code IS NULL THEN RETURN NEW; END IF;
    SELECT coalesce(nullif(btrim(profile->>'numberPrefix'),''),'律') INTO STRICT prefix
        FROM law_firm WHERE id=NEW.firm_id;
    NEW."intakeNo" := oa_issue_number(NEW.firm_id,'intake:'||code,
        extract(year FROM NEW.record_date)::int,prefix,NULL,NEW.id);
    RETURN NEW;
END $$;

CREATE FUNCTION oa_assign_dispatch_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    reserved text;
    yr integer;
    series text;
BEGIN
    IF TG_OP='INSERT' THEN
        -- Do not allocate on both sides of an upsert.
        IF TG_TABLE_NAME='oa_letter_request' THEN
            IF EXISTS (SELECT FROM oa_letter_request WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN RETURN NEW; END IF;
        ELSIF EXISTS (SELECT FROM oa_seal_request WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN RETURN NEW;
        END IF;
    ELSE
        IF TG_TABLE_NAME='oa_letter_request' AND nullif(OLD.extra_fields->>'letterNo','') IS NOT NULL THEN
            NEW.extra_fields := NEW.extra_fields || jsonb_build_object('letterNo',OLD.extra_fields->>'letterNo');
        END IF;
        IF OLD."issuedNo" IS NOT NULL THEN
            NEW."issuedNo" := OLD."issuedNo";
            RETURN NEW;
        END IF;
    END IF;

    IF TG_TABLE_NAME='oa_letter_request' THEN
        reserved := nullif(NEW.extra_fields->>'letterNo','');
        IF reserved IS NOT NULL THEN
            -- A generated document already bears this number. Registration
            -- must use that number even after a change of rules or calendar year.
            IF TG_OP='INSERT' OR reserved IS DISTINCT FROM OLD.extra_fields->>'letterNo' THEN
                PERFORM oa_claim_number(NEW.firm_id,reserved,NEW.id);
            END IF;
            IF NEW.status='已签发' OR NEW."issuedNo" IS NOT NULL THEN NEW."issuedNo" := reserved; END IF;
            RETURN NEW;
        END IF;
    END IF;
    IF NEW.status='已签发' AND nullif(NEW.extra_fields->>'importId','') IS NULL
          AND (TG_OP='UPDATE' OR NEW."issuedNo" IS NULL) THEN
        yr := extract(year FROM coalesce(NEW."issuedDay",(statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date));
        series := CASE NEW.type WHEN '介绍信' THEN 'intro' WHEN '调查专用证明' THEN 'proof'
                  ELSE 'ordinary:'||coalesce(NEW.type,'全所') END;
        NEW."issuedNo" := oa_issue_number(NEW.firm_id,series,yr,NULL,NULL,NEW.id);
        IF series IN ('intro','proof') THEN
            NEW.extra_fields := NEW.extra_fields || jsonb_build_object('issueSeries',NEW.type,'issueYear',yr::text,
                'issueSequence',substring(NEW."issuedNo" FROM '([0-9]+)号$')::bigint::text);
        END IF;
    ELSE
        PERFORM oa_claim_number(NEW.firm_id,NEW."issuedNo",NEW.id);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER oa_assign_letter_number BEFORE INSERT OR UPDATE ON oa_letter_request
    FOR EACH ROW EXECUTE FUNCTION oa_assign_dispatch_number();
CREATE TRIGGER oa_assign_seal_number BEFORE INSERT OR UPDATE ON oa_seal_request
    FOR EACH ROW EXECUTE FUNCTION oa_assign_dispatch_number();

CREATE FUNCTION oa_assign_archive_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    prefix text;
BEGIN
    IF TG_OP='INSERT' THEN
        IF EXISTS (SELECT FROM oa_archive_request WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN RETURN NEW; END IF;
    ELSIF OLD."archiveNo" IS NOT NULL THEN
        NEW."archiveNo" := OLD."archiveNo";
        RETURN NEW;
    END IF;

    -- Manual archive acceptance takes place outside the workflow worker.
    IF TG_OP='UPDATE' AND NEW."importId" IS NULL AND NEW."oldNo" IS NULL
       AND (NEW.status='待财务完结' OR
            (NEW.status='已归档' AND OLD.status<>'已归档' AND NEW."archiveNo" IS NULL)) THEN
        prefix := nullif(btrim(NEW.extra_fields->>'archivePrefix'),'');
        NEW."archiveNo" := oa_issue_number(NEW.firm_id,'archive',
            extract(year FROM statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::int,prefix,
            CASE WHEN prefix IS NOT NULL THEN coalesce(NEW.extra_fields->>'archiveParams','') END,NEW.id);
    ELSE
        PERFORM oa_claim_number(NEW.firm_id,NEW."archiveNo",NEW.id);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER oa_assign_archive_number BEFORE INSERT OR UPDATE ON oa_archive_request
    FOR EACH ROW EXECUTE FUNCTION oa_assign_archive_number();

CREATE FUNCTION oa_reserve_opinion_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF EXISTS (SELECT FROM oa_contract_opinion WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN RETURN NEW; END IF;
    ELSIF nullif(OLD.extra_fields->>'issuedNo','') IS NOT NULL THEN
        NEW.extra_fields := NEW.extra_fields || jsonb_build_object('issuedNo',OLD.extra_fields->>'issuedNo');
        RETURN NEW;
    END IF;
    PERFORM oa_claim_number(NEW.firm_id,NEW.extra_fields->>'issuedNo',NEW.id);
    RETURN NEW;
END $$;

CREATE TRIGGER oa_reserve_opinion_number BEFORE INSERT OR UPDATE ON oa_contract_opinion
    FOR EACH ROW EXECUTE FUNCTION oa_reserve_opinion_number();

SET CONSTRAINTS ALL DEFERRED;
