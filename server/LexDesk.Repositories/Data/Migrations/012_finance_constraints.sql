-- Check final totals after all installments and allocation lines of a command have been written.
CREATE FUNCTION oa_check_allocated_amounts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE receipt_key text; contract_key text;
BEGIN
    IF TG_TABLE_NAME='oa_receipt_allocation' THEN
        receipt_key:=NEW.receipt_id;
        contract_key:=NEW.contract_id;
    ELSIF TG_TABLE_NAME='oa_receipt' THEN
        receipt_key:=NEW.id;
    ELSE
        contract_key:=NEW.id;
    END IF;
    IF receipt_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM oa_receipt r JOIN oa_receipt_allocation a ON (a.firm_id,a.receipt_id)=(r.firm_id,r.id)
        WHERE r.firm_id=NEW.firm_id AND r.id=receipt_key GROUP BY r.amount HAVING sum(a.fee+a.deposit)>r.amount
    ) THEN RAISE EXCEPTION '核销分摊超过到账金额' USING ERRCODE='23514'; END IF;
    IF contract_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM oa_contract_installment c JOIN oa_receipt_allocation a ON (a.firm_id,a.contract_id)=(c.firm_id,c.id)
        WHERE c.firm_id=NEW.firm_id AND c.id=contract_key GROUP BY c.amount HAVING sum(a.fee)>c.amount
    ) THEN RAISE EXCEPTION '律师费核销超过本期应收' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER oa_check_allocation AFTER INSERT OR UPDATE ON oa_receipt_allocation
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION oa_check_allocated_amounts();
CREATE CONSTRAINT TRIGGER oa_check_receipt AFTER UPDATE OF amount ON oa_receipt
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION oa_check_allocated_amounts();
CREATE CONSTRAINT TRIGGER oa_check_contract AFTER UPDATE OF amount ON oa_contract_installment
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION oa_check_allocated_amounts();

CREATE UNIQUE INDEX oa_archive_number_uq ON oa_archive_request(firm_id,"archiveNo") WHERE "archiveNo" IS NOT NULL;
CREATE UNIQUE INDEX oa_letter_number_uq ON oa_letter_request(firm_id,"issuedNo") WHERE "issuedNo" IS NOT NULL;
CREATE UNIQUE INDEX oa_seal_number_uq ON oa_seal_request(firm_id,"issuedNo") WHERE "issuedNo" IS NOT NULL;
