CREATE SEQUENCE test_engine_commit_attempt;
CREATE FUNCTION test_engine_commit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF nextval('test_engine_commit_attempt') = 1 THEN
        RAISE EXCEPTION 'Simulated lost OA commit';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER test_once_after_engine_commit AFTER INSERT ON wf_intake_action
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_engine_commit_failure();

