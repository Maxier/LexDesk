-- Only installed in the disposable concurrency database. Slow the enqueue
-- while the real task lock is held, without delaying engine completion.
CREATE FUNCTION test_slow_countersign() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM oa_office_request
               WHERE firm_id=NEW.firm_id AND id=NEW.source_id AND title='十人全员会签') THEN
        PERFORM pg_sleep(1.8);
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER test_slow_countersign BEFORE INSERT ON wf_intake_command
    FOR EACH ROW WHEN (NEW.action='通过') EXECUTE FUNCTION test_slow_countersign();
