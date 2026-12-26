-- The document ID stays stable for workflow, file and accounting references.
-- Only approval populates caseNo. This column belongs to the database and is
-- deliberately absent from the writable fields in oa_ledger_mapping.
-- A full upgrade may have loaded legacy rows earlier in this transaction.
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE oa_case ADD COLUMN "intakeNo" text;
SET CONSTRAINTS ALL DEFERRED;

-- Imported cases and previously issued numbers in the new format occupy the
-- same namespace as pending applications. Do not exclude deleted records.
CREATE UNIQUE INDEX oa_intake_number_uq
    ON oa_case(firm_id, (coalesce("intakeNo","caseNo")));
ALTER TABLE oa_case ADD CONSTRAINT oa_intake_issued_number CHECK (
    "caseNo" !~ '^（[0-9]{4}）鄂三立律(民|刑|行)代字第[0-9]{3,}号$'
    OR "intakeNo" IS NULL OR "caseNo" = "intakeNo"
);

CREATE FUNCTION oa_assign_intake_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    code text;
    yr integer;
    serial bigint;
    prefix text;
BEGIN
    -- oa_write_document uses INSERT ... ON CONFLICT DO UPDATE. The UPDATE
    -- trigger handles an existing row, so the INSERT must not consume a number.
    NEW.extra_fields := NEW.extra_fields - 'intakeNo';
    IF TG_OP = 'INSERT' THEN
        NEW."intakeNo" := NULL;
        IF EXISTS (SELECT FROM oa_case WHERE firm_id=NEW.firm_id AND id=NEW.id) THEN
            RETURN NEW;
        END IF;
    ELSIF OLD."intakeNo" IS NOT NULL AND
          (OLD.type IS NOT DISTINCT FROM NEW.type OR OLD."caseNo" IS NOT NULL) THEN
        NEW."intakeNo" := OLD."intakeNo";
        RETURN NEW;
    END IF;

    NEW."intakeNo" := NULL;
    IF NEW."importId" IS NOT NULL OR NEW."oldNo" IS NOT NULL THEN RETURN NEW; END IF;
    IF NEW."caseNo" ~ '^（[0-9]{4}）鄂三立律(民|刑|行)代字第[0-9]{3,}号$' THEN
        NEW."intakeNo" := NEW."caseNo";
        RETURN NEW;
    END IF;
    code := CASE NEW.type WHEN '民事' THEN '民代' WHEN '刑事' THEN '刑代' WHEN '行政' THEN '行代' END;
    IF code IS NULL THEN RETURN NEW; END IF;

    yr := extract(year FROM NEW.record_date);
    prefix := '（'||yr||'）鄂三立律'||code||'字第';
    LOOP
        -- The upsert serializes only this firm's series for this type and year.
        INSERT INTO oa_number_series VALUES(NEW.firm_id,'intake:'||code,yr,1)
        ON CONFLICT(firm_id,category,number_year) DO UPDATE
            SET last_number=oa_number_series.last_number+1
        RETURNING last_number INTO serial;
        NEW."intakeNo" := prefix||lpad(serial::text,greatest(3,length(serial::text)),'0')||'号';
        EXIT WHEN NOT EXISTS (
            SELECT FROM oa_case WHERE firm_id=NEW.firm_id AND "caseNo"=NEW."intakeNo"
        );
    END LOOP;
    RETURN NEW;
END $$;

CREATE TRIGGER oa_assign_intake_number BEFORE INSERT OR UPDATE ON oa_case
    FOR EACH ROW EXECUTE FUNCTION oa_assign_intake_number();

-- Assign existing applications in a stable order, leaving issued case numbers intact.
DO $$
DECLARE item record;
BEGIN
    FOR item IN SELECT firm_id,id FROM oa_case
        WHERE type IN ('民事','刑事','行政') AND "importId" IS NULL AND "oldNo" IS NULL
        ORDER BY firm_id,record_date,id
    LOOP
        UPDATE oa_case SET "intakeNo"=NULL WHERE firm_id=item.firm_id AND id=item.id;
    END LOOP;
END $$;
