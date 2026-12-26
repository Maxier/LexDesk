-- Installed only in the disposable concurrency database. nextval survives a
-- transaction rollback, so exactly one request loses its first attempt.
CREATE SEQUENCE test_intake_attempt;
CREATE FUNCTION test_intake_abort_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF nextval('test_intake_attempt') = 1 THEN
        RAISE EXCEPTION 'test rollback after allocating a number' USING ERRCODE='40P01';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER test_intake_rollback AFTER INSERT ON oa_case
    FOR EACH ROW WHEN (NEW.title='并发回滚受案') EXECUTE FUNCTION test_intake_abort_once();
