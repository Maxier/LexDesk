SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE law_firm
    ADD COLUMN profile jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(profile) = 'object'),
    ADD COLUMN profile_version bigint NOT NULL DEFAULT 0 CHECK (profile_version >= 0);

CREATE TABLE oa_letter_template (
    firm_id uuid NOT NULL REFERENCES law_firm(id),
    template text NOT NULL CHECK (template IN ('civil','criminal','aid')),
    filename text NOT NULL,
    content bytea NOT NULL CHECK (octet_length(content) > 0),
    PRIMARY KEY (firm_id,template)
);

-- A historical case can have a legacy caseNo that differs from its intakeNo.
-- Validate equality at issuance below, not by matching today's firm prefix.
ALTER TABLE oa_case DROP CONSTRAINT oa_intake_issued_number,
    ADD CONSTRAINT oa_intake_number_format CHECK (
        "intakeNo" IS NULL OR "intakeNo" ~ '^（[0-9]{4}）.+[民刑行]代字第[0-9]{3,}号$'
    );

CREATE OR REPLACE FUNCTION oa_assign_intake_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    code text;
    yr integer;
    serial bigint;
    prefix text;
BEGIN
    NEW.extra_fields := NEW.extra_fields - 'intakeNo';
    IF TG_OP = 'INSERT' THEN
        -- oa_write_document upserts. Do not consume a number on the INSERT
        -- side if the UPDATE trigger will handle this document.
        NEW."intakeNo" := NULL;
        IF EXISTS (SELECT FROM oa_case WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN
            RETURN NEW;
        END IF;
    ELSE
        IF OLD."caseNo" IS NOT NULL THEN
            NEW."caseNo" := OLD."caseNo";
        ELSIF NEW."caseNo" IS NOT NULL AND OLD."intakeNo" IS NOT NULL
              AND NEW."caseNo" <> OLD."intakeNo" THEN
            RAISE EXCEPTION 'Issued case number must match its intake number' USING ERRCODE='23514';
        END IF;
        IF OLD."intakeNo" IS NOT NULL AND
           (OLD.type IS NOT DISTINCT FROM NEW.type OR NEW."caseNo" IS NOT NULL) THEN
            NEW."intakeNo" := OLD."intakeNo";
            RETURN NEW;
        END IF;
    END IF;

    NEW."intakeNo" := NULL;
    IF NEW."importId" IS NOT NULL OR NEW."oldNo" IS NOT NULL THEN RETURN NEW; END IF;
    IF NEW."caseNo" ~ '^（[0-9]{4}）.+[民刑行]代字第[0-9]{3,}号$' THEN
        NEW."intakeNo" := NEW."caseNo";
        RETURN NEW;
    END IF;
    code := CASE NEW.type WHEN '民事' THEN '民代' WHEN '刑事' THEN '刑代' WHEN '行政' THEN '行代' END;
    IF code IS NULL THEN RETURN NEW; END IF;

    yr := extract(year FROM NEW.record_date);
    SELECT '（'||yr||'）'||coalesce(nullif(btrim(profile->>'numberPrefix'),''),'律')||code||'字第'
      INTO STRICT prefix FROM law_firm WHERE id=NEW.firm_id;
    LOOP
        -- The prefix is presentation only. Changing it cannot reset the
        -- per-firm/category/year sequence or recycle a deleted record's number.
        INSERT INTO oa_number_series VALUES(NEW.firm_id,'intake:'||code,yr,1)
        ON CONFLICT(firm_id,category,number_year) DO UPDATE
            SET last_number=oa_number_series.last_number+1
        RETURNING last_number INTO serial;
        NEW."intakeNo" := prefix||lpad(serial::text,greatest(3,length(serial::text)),'0')||'号';
        EXIT WHEN NOT EXISTS (
            SELECT FROM oa_case WHERE firm_id=NEW.firm_id AND
                ("caseNo"=NEW."intakeNo" OR coalesce("intakeNo","caseNo")=NEW."intakeNo")
        );
    END LOOP;
    RETURN NEW;
END $$;

-- All pending migrations run in one transaction. Only when 044 itself just
-- created the trigger, redo its uncommitted backfill using the generic prefix.
-- Never renumber an existing installation's saved applications or cases.
DO $$
DECLARE item record;
BEGIN
    IF EXISTS (SELECT FROM pg_trigger WHERE tgrelid='oa_case'::regclass
               AND tgname='oa_assign_intake_number' AND xmin=pg_current_xact_id()::xid) THEN
        ALTER TABLE oa_case DISABLE TRIGGER oa_assign_intake_number;
        UPDATE oa_case SET "intakeNo"=NULL
            WHERE "intakeNo" IS NOT NULL AND "intakeNo" IS DISTINCT FROM "caseNo";
        ALTER TABLE oa_case ENABLE TRIGGER oa_assign_intake_number;
        DELETE FROM oa_number_series WHERE category IN ('intake:民代','intake:刑代','intake:行代')
            AND xmin=pg_current_xact_id()::xid;
        FOR item IN SELECT firm_id,id FROM oa_case
            WHERE type IN ('民事','刑事','行政') AND "importId" IS NULL AND "oldNo" IS NULL
                AND "intakeNo" IS NULL
            ORDER BY firm_id,record_date,id
        LOOP
            UPDATE oa_case SET "intakeNo"=NULL WHERE firm_id=item.firm_id AND id=item.id;
        END LOOP;
    END IF;
END $$;

SET CONSTRAINTS ALL DEFERRED;
