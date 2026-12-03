-- Keep pre-migration source documents for reconciliation. New writes use the domain tables.
ALTER TABLE oa_record RENAME COLUMN body TO legacy_document;
ALTER TABLE oa_record ALTER COLUMN legacy_document DROP NOT NULL;
ALTER TABLE oa_record ADD COLUMN kind text;
UPDATE oa_record SET kind = legacy_document->>'kind';
ALTER TABLE oa_record ALTER COLUMN kind SET NOT NULL;

CREATE TABLE oa_document_columns (
    firm_id uuid NOT NULL,
    id text NOT NULL,
    title text NOT NULL,
    status text NOT NULL,
    owner_id text,
    team_id text,
    case_id text,
    record_date date NOT NULL,
    extra_fields jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE oa_case (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "defendant" text,
    "relationship" text,
    "subject" text,
    "serviceTerm" text,
    "lawyer" text,
    "assistants" text,
    "secret" text,
    "feeType" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "ratio" numeric CHECK ("ratio" BETWEEN 0 AND 100),
    "target" numeric CHECK ("target" >= 0 AND scale("target") <= 2),
    "applied" date,
    "signed" date,
    "interview" date,
    "feeBasis" text,
    "caseNo" text,
    "approved" date,
    "oldNo" text,
    "importId" text,
    "conflictDecision" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_client (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "alias" text,
    "identity" text,
    "phone" text,
    "contact" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_adviser_agreement (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "client" text,
    "business" text,
    "subs" text,
    "lawyer" text,
    "signed" date,
    "start" date,
    "end" date,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "exempt" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_client_service (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "client" text,
    "type" text,
    "lawyer" text,
    "day" date,
    "nextDate" date,
    "letterId" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_case_closure (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "day" date,
    "contract" text,
    "result" text,
    "settlement" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_conflict_check (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "client" text,
    "opponent" text,
    "source" text,
    "evidence" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_letter_request (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "path" text,
    "oldNo" text,
    "proof" text,
    "due" date,
    "type" text,
    "party" text,
    "recipient" text,
    "copies" text,
    "client" text,
    "issuedNo" text,
    "issuedDay" date,
    "template" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_seal_request (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "client" text,
    "seal" text,
    "recipient" text,
    "copies" text,
    "issuedNo" text,
    "issuedDay" date,
    "template" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_contract_installment (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "client" text,
    "feeType" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "installment" text,
    "due" date,
    "trigger" text,
    "oldNo" text,
    "importId" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_receipt (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "payer" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "day" date,
    "voucher" text,
    "claimant" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_invoice_request (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "buyer" text,
    "taxId" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "installment" text,
    "reason" text,
    "actual" numeric CHECK ("actual" >= 0 AND scale("actual") <= 2),
    "ticket" text,
    "issuedDay" date,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_deposit_entry (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "voucher" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_deposit_refund (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "account" text,
    "voucher" text,
    "paidDay" date,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_expense_claim (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "voucher" text,
    "paidDay" date,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_income_distribution (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "beneficiary" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "tax" numeric CHECK ("tax" BETWEEN 0 AND 100),
    "rate" numeric CHECK ("rate" BETWEEN 0 AND 100),
    "net" numeric CHECK ("net" >= 0 AND scale("net") <= 2),
    "voucher" text,
    "paidDay" date,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_case_file (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "category" text,
    "carrier" text,
    "location" text,
    "handover" text,
    "order" text,
    "version" integer,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_archive_request (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "location" text,
    "handover" text,
    "checklist" text,
    "archiveNo" text,
    "frozen" jsonb,
    "oldNo" text,
    "importId" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_archive_loan (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "due" date,
    "purpose" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_announcement (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "audience" text,
    "content" text,
    "published" date,
    "readers" text,
    "recipients" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_library_document (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "year" text,
    "purpose" text,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_office_request (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "day" date,
    "content" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_calendar_entry (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "day" date,
    "time" text,
    "endTime" text,
    "person" text,
    "repeat" text,
    "remind" text,
    "place" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_approval_task (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "source" text,
    "process" text,
    "currentRole" text,
    "flowId" text,
    "version" integer,
    "plan" jsonb,
    "assignee" text,
    "signedBy" text,
    "step" integer,
    "node" text,
    "snapshot" jsonb,
    "due" date,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_notification (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "source" text,
    "recipients" text,
    "readers" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_historical_entry (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "oldNo" text,
    "amount" numeric CHECK ("amount" >= 0 AND scale("amount") <= 2),
    "expected" numeric CHECK ("expected" >= 0 AND scale("expected") <= 2),
    "mapping" text,
    "posted" text,
    "confirmed" date,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_approval_definition (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "process" text,
    "teams" text,
    "reviewer" text,
    "nextRole" text,
    "extraStages" jsonb,
    "fallback" text,
    "scope" text,
    "mode" text,
    "condition" text,
    "threshold" numeric CHECK ("threshold" >= 0 AND scale("threshold") <= 2),
    "returns" text,
    "withdraw" text,
    "version" integer,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_business_rule (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "value" text,
    "applies" text,
    "effective" date,
    "version" integer,
    "note" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_business_role (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "duty" text,
    "scope" text,
    "menus" text,
    "actions" text,
    "pageOps" jsonb,
    "members" text,
    "assignedMembers" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_staff_profile (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "phone" text,
    "account" text,
    "teams" text,
    "department" text,
    "roles" text,
    "accountRoles" text,
    "accountManager" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE oa_organization_profile (
    LIKE oa_document_columns INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    "type" text,
    "parent" text,
    "leader" text,
    "members" text,
    "transfer" text,
    PRIMARY KEY (firm_id, id),
    FOREIGN KEY (firm_id, id) REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED
);
-- Only the concrete tables carry rows.
DROP TABLE oa_document_columns;
ALTER TABLE oa_case ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_case ADD FOREIGN KEY (firm_id, "importId") REFERENCES oa_historical_entry(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_case_case_idx ON oa_case(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_client ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_client_case_idx ON oa_client(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_adviser_agreement ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_adviser_agreement ADD FOREIGN KEY (firm_id, "client") REFERENCES oa_client(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_adviser_agreement_case_idx ON oa_adviser_agreement(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_client_service ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_client_service ADD FOREIGN KEY (firm_id, "client") REFERENCES oa_client(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_client_service ADD FOREIGN KEY (firm_id, "letterId") REFERENCES oa_letter_request(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_client_service_case_idx ON oa_client_service(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_case_closure ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_case_closure ADD FOREIGN KEY (firm_id, "contract") REFERENCES oa_contract_installment(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_case_closure_case_idx ON oa_case_closure(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_conflict_check ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_conflict_check ADD FOREIGN KEY (firm_id, "source") REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_conflict_check_case_idx ON oa_conflict_check(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_letter_request ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_letter_request_case_idx ON oa_letter_request(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_seal_request ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_seal_request_case_idx ON oa_seal_request(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_contract_installment ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_contract_installment ADD FOREIGN KEY (firm_id, "importId") REFERENCES oa_historical_entry(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_contract_installment_case_idx ON oa_contract_installment(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_receipt ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_receipt_case_idx ON oa_receipt(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_invoice_request ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_invoice_request_case_idx ON oa_invoice_request(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_deposit_entry ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_deposit_entry_case_idx ON oa_deposit_entry(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_deposit_refund ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_deposit_refund_case_idx ON oa_deposit_refund(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_expense_claim ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_expense_claim_case_idx ON oa_expense_claim(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_income_distribution ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_income_distribution_case_idx ON oa_income_distribution(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_case_file ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_case_file_case_idx ON oa_case_file(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_archive_request ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_archive_request ADD FOREIGN KEY (firm_id, "importId") REFERENCES oa_historical_entry(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_archive_request_case_idx ON oa_archive_request(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_archive_loan ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_archive_loan_case_idx ON oa_archive_loan(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_announcement ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_announcement_case_idx ON oa_announcement(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_library_document ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_library_document_case_idx ON oa_library_document(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_office_request ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_office_request_case_idx ON oa_office_request(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_calendar_entry ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_calendar_entry_case_idx ON oa_calendar_entry(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_approval_task ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_task ADD FOREIGN KEY (firm_id, "source") REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_task ADD FOREIGN KEY (firm_id, "flowId") REFERENCES oa_approval_definition(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_task ADD FOREIGN KEY (firm_id, "currentRole") REFERENCES oa_business_role(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_task ADD FOREIGN KEY (firm_id, "assignee") REFERENCES oa_staff_profile(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_approval_task_case_idx ON oa_approval_task(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_notification ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_notification ADD FOREIGN KEY (firm_id, "source") REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_notification_case_idx ON oa_notification(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_historical_entry ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_historical_entry ADD FOREIGN KEY (firm_id, "posted") REFERENCES oa_record(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_historical_entry_case_idx ON oa_historical_entry(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_approval_definition ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_definition ADD FOREIGN KEY (firm_id, "reviewer") REFERENCES oa_business_role(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_definition ADD FOREIGN KEY (firm_id, "nextRole") REFERENCES oa_business_role(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE oa_approval_definition ADD FOREIGN KEY (firm_id, "fallback") REFERENCES oa_business_role(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_approval_definition_case_idx ON oa_approval_definition(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_business_rule ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_business_rule_case_idx ON oa_business_rule(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_business_role ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_business_role_case_idx ON oa_business_role(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_staff_profile ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_staff_profile_case_idx ON oa_staff_profile(firm_id, case_id) WHERE case_id IS NOT NULL;
ALTER TABLE oa_organization_profile ADD FOREIGN KEY (firm_id, case_id) REFERENCES oa_case(firm_id, id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX oa_organization_profile_case_idx ON oa_organization_profile(firm_id, case_id) WHERE case_id IS NOT NULL;
CREATE UNIQUE INDEX oa_case_number_uq ON oa_case(firm_id, "caseNo") WHERE "caseNo" IS NOT NULL;
CREATE UNIQUE INDEX oa_import_original_uq ON oa_historical_entry(firm_id, type, "oldNo") WHERE status <> '已删除';
CREATE INDEX oa_approval_source_idx ON oa_approval_task(firm_id, source, status);

CREATE TABLE oa_case_party (
    firm_id uuid NOT NULL, case_id text NOT NULL,
    party_role text NOT NULL CHECK (party_role IN ('client','opponent')),
    position integer NOT NULL, name text NOT NULL,
    PRIMARY KEY (firm_id, case_id, party_role, position),
    FOREIGN KEY (firm_id,case_id) REFERENCES oa_case(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_case_party_name_idx ON oa_case_party(firm_id,name);
CREATE TABLE oa_receipt_allocation (
    firm_id uuid NOT NULL, receipt_id text NOT NULL, position integer NOT NULL,
    contract_id text NOT NULL, fee numeric(14,2) NOT NULL CHECK (fee >= 0),
    deposit numeric(14,2) NOT NULL CHECK (deposit >= 0), booked_on date NOT NULL,
    PRIMARY KEY (firm_id,receipt_id,position), CHECK (fee+deposit>0),
    FOREIGN KEY (firm_id,receipt_id) REFERENCES oa_receipt(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (firm_id,contract_id) REFERENCES oa_contract_installment(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_allocation_contract_idx ON oa_receipt_allocation(firm_id,contract_id);
ALTER TABLE oa_attachment ADD UNIQUE (firm_id,id);
CREATE TABLE oa_record_attachment (
    firm_id uuid NOT NULL, record_id text NOT NULL, position integer NOT NULL,
    file_name text NOT NULL, attachment_id uuid,
    PRIMARY KEY(firm_id,record_id,position),
    FOREIGN KEY(firm_id,record_id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,attachment_id) REFERENCES oa_attachment(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX oa_record_attachment_file_idx ON oa_record_attachment(firm_id,attachment_id);

CREATE TABLE oa_approval_stage (
    firm_id uuid NOT NULL, task_id text NOT NULL, step_index integer NOT NULL,
    role_id text NOT NULL, node_name text NOT NULL,
    PRIMARY KEY(firm_id,task_id,step_index),
    FOREIGN KEY(firm_id,task_id) REFERENCES oa_approval_task(firm_id,id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(firm_id,role_id) REFERENCES oa_business_role(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE oa_document_history (
    firm_id uuid NOT NULL, record_id text NOT NULL, position integer NOT NULL,
    occurred_at text NOT NULL, actor_id text, actor_name text NOT NULL,
    action text NOT NULL, note text, before_values jsonb, after_values jsonb,
    PRIMARY KEY(firm_id,record_id,position),
    FOREIGN KEY(firm_id,record_id) REFERENCES oa_record(firm_id,id) DEFERRABLE INITIALLY DEFERRED
);

CREATE VIEW oa_ledger_mapping(kind, relation_name, fields) AS VALUES
    ('intake', 'oa_case', ARRAY['type', 'defendant', 'relationship', 'subject', 'serviceTerm', 'lawyer', 'assistants', 'secret', 'feeType', 'amount', 'ratio', 'target', 'applied', 'signed', 'interview', 'feeBasis', 'caseNo', 'approved', 'oldNo', 'importId', 'conflictDecision', 'note']),
    ('clients', 'oa_client', ARRAY['type', 'alias', 'identity', 'phone', 'contact', 'note']),
    ('advisers', 'oa_adviser_agreement', ARRAY['client', 'business', 'subs', 'lawyer', 'signed', 'start', 'end', 'amount', 'exempt']),
    ('services', 'oa_client_service', ARRAY['client', 'type', 'lawyer', 'day', 'nextDate', 'letterId', 'note']),
    ('closing', 'oa_case_closure', ARRAY['type', 'day', 'contract', 'result', 'settlement']),
    ('checks', 'oa_conflict_check', ARRAY['client', 'opponent', 'source', 'evidence']),
    ('letters', 'oa_letter_request', ARRAY['path', 'oldNo', 'proof', 'due', 'type', 'party', 'recipient', 'copies', 'client', 'issuedNo', 'issuedDay', 'template', 'note']),
    ('seals', 'oa_seal_request', ARRAY['type', 'client', 'seal', 'recipient', 'copies', 'issuedNo', 'issuedDay', 'template', 'note']),
    ('contracts', 'oa_contract_installment', ARRAY['client', 'feeType', 'amount', 'installment', 'due', 'trigger', 'oldNo', 'importId', 'note']),
    ('receipts', 'oa_receipt', ARRAY['payer', 'amount', 'day', 'voucher', 'claimant', 'note']),
    ('invoices', 'oa_invoice_request', ARRAY['buyer', 'taxId', 'amount', 'installment', 'reason', 'actual', 'ticket', 'issuedDay']),
    ('cashDeposits', 'oa_deposit_entry', ARRAY['amount', 'voucher', 'note']),
    ('deposits', 'oa_deposit_refund', ARRAY['amount', 'account', 'voucher', 'paidDay', 'note']),
    ('expenses', 'oa_expense_claim', ARRAY['type', 'amount', 'voucher', 'paidDay', 'note']),
    ('shares', 'oa_income_distribution', ARRAY['beneficiary', 'amount', 'tax', 'rate', 'net', 'voucher', 'paidDay', 'note']),
    ('files', 'oa_case_file', ARRAY['category', 'carrier', 'location', 'handover', 'order', 'version']),
    ('archives', 'oa_archive_request', ARRAY['location', 'handover', 'checklist', 'archiveNo', 'frozen', 'oldNo', 'importId', 'note']),
    ('loans', 'oa_archive_loan', ARRAY['type', 'due', 'purpose']),
    ('notices', 'oa_announcement', ARRAY['audience', 'content', 'published', 'readers', 'recipients']),
    ('library', 'oa_library_document', ARRAY['type', 'year', 'purpose', 'note']),
    ('office', 'oa_office_request', ARRAY['type', 'day', 'content']),
    ('calendar', 'oa_calendar_entry', ARRAY['type', 'day', 'time', 'endTime', 'person', 'repeat', 'remind', 'place']),
    ('tasks', 'oa_approval_task', ARRAY['source', 'process', 'currentRole', 'flowId', 'version', 'plan', 'assignee', 'signedBy', 'step', 'node', 'snapshot', 'due']),
    ('events', 'oa_notification', ARRAY['source', 'recipients', 'readers']),
    ('imports', 'oa_historical_entry', ARRAY['type', 'oldNo', 'amount', 'expected', 'mapping', 'posted', 'confirmed', 'note']),
    ('flows', 'oa_approval_definition', ARRAY['process', 'teams', 'reviewer', 'nextRole', 'extraStages', 'fallback', 'scope', 'mode', 'condition', 'threshold', 'returns', 'withdraw', 'version', 'note']),
    ('rules', 'oa_business_rule', ARRAY['type', 'value', 'applies', 'effective', 'version', 'note']),
    ('roles', 'oa_business_role', ARRAY['duty', 'scope', 'menus', 'actions', 'pageOps', 'members', 'assignedMembers']),
    ('people', 'oa_staff_profile', ARRAY['phone', 'account', 'teams', 'department', 'roles', 'accountRoles', 'accountManager']),
    ('departments', 'oa_organization_profile', ARRAY['type', 'parent', 'leader', 'members', 'transfer']);

-- The legacy rule engine consumes strings. Monetary values, dates, foreign keys and
-- allocations are read back from the typed columns every time a command is evaluated.
DO $$
DECLARE m record; parts text[] := '{}';
BEGIN
    FOR m IN SELECT * FROM oa_ledger_mapping LOOP
        parts := array_append(parts, format(
            'SELECT firm_id,id,%L::text kind,title,status,owner_id,team_id,case_id,record_date,
             extra_fields || COALESCE((SELECT jsonb_object_agg(k,v)
               FROM jsonb_each_text(jsonb_strip_nulls(to_jsonb(t) - ARRAY[''firm_id'',''id'',''title'',''status'',''owner_id'',''team_id'',''case_id'',''record_date'',''extra_fields''])) AS e(k,v)),''{}'') AS data
             FROM %I t', m.kind, m.relation_name));
    END LOOP;
    EXECUTE 'CREATE VIEW oa_domain_document AS ' || array_to_string(parts, ' UNION ALL ');
END $$;

CREATE VIEW oa_workspace_record AS
SELECT d.firm_id,d.id,jsonb_build_object(
    'id',d.id,'kind',d.kind,'title',d.title,'status',d.status,'owner',coalesce(d.owner_id,''),
    'team',coalesce(d.team_id,''),'caseId',coalesce(d.case_id,''),'date',d.record_date,
    'data',d.data || coalesce((SELECT jsonb_build_object('materials',string_agg(file_name ||
      coalesce('~' || attachment_id::text,''),'、' ORDER BY position)) FROM oa_record_attachment
      WHERE firm_id=d.firm_id AND record_id=d.id HAVING count(*)>0),'{}') || CASE d.kind
      WHEN 'intake' THEN coalesce((SELECT jsonb_object_agg(party_role,names) FROM
        (SELECT party_role,string_agg(name,'、' ORDER BY position) names FROM oa_case_party
         WHERE firm_id=d.firm_id AND case_id=d.id GROUP BY party_role) p),'{}')
      WHEN 'tasks' THEN coalesce((SELECT jsonb_build_object('stagePlan',jsonb_agg(jsonb_build_object(
        'role',role_id,'name',node_name) ORDER BY step_index)::text) FROM oa_approval_stage
        WHERE firm_id=d.firm_id AND task_id=d.id HAVING count(*)>0),'{}')
      WHEN 'receipts' THEN coalesce((SELECT jsonb_build_object('used',sum(fee)::text,'held',sum(deposit)::text,
        'allocations',jsonb_agg(jsonb_build_object('contract',contract_id,'fee',fee::text,'deposit',deposit::text,
        'date',booked_on) ORDER BY position)::text) FROM oa_receipt_allocation
        WHERE firm_id=d.firm_id AND receipt_id=d.id HAVING count(*)>0),'{}')
      ELSE '{}'::jsonb END,
    'history',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at',occurred_at,
      'by',actor_name,'actor',actor_id,'action',action,'note',note,'snapshot',before_values,'after',after_values))
      ORDER BY position) FROM oa_document_history WHERE firm_id=d.firm_id AND record_id=d.id),'[]')) AS body
FROM oa_domain_document d;

CREATE FUNCTION oa_write_record(tenant uuid, doc jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    m record; key text := doc->>'id'; typ text := doc->>'kind'; data jsonb := doc->'data';
    field_data jsonb; extras jsonb; columns_to_set text;
BEGIN
    SELECT * INTO STRICT m FROM oa_ledger_mapping WHERE kind=typ;
    INSERT INTO oa_record(firm_id,id,kind) VALUES(tenant,key,typ) ON CONFLICT(firm_id,id) DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM oa_record WHERE firm_id=tenant AND id=key AND kind=typ) THEN
        RAISE EXCEPTION 'Document type cannot change';
    END IF;
    SELECT coalesce(jsonb_object_agg(k,CASE WHEN k IN ('plan','snapshot','frozen','pageOps','extraStages')
      THEN (v #>> '{}')::jsonb ELSE v END),'{}') INTO field_data
      FROM jsonb_each(data) e(k,v) WHERE k=ANY(m.fields) AND v <> '""'::jsonb;
    SELECT coalesce(jsonb_object_agg(k,v),'{}') INTO extras
      FROM jsonb_each(data) e(k,v) WHERE NOT field_data ? k;
    IF coalesce(data->>'materials','') <> '' THEN
        extras:=extras-'materials';
    END IF;
    DELETE FROM oa_record_attachment WHERE firm_id=tenant AND record_id=key;
    INSERT INTO oa_record_attachment
      SELECT tenant,key,n,split_part(material,'~',1),nullif(split_part(material,'~',2),'')::uuid
      FROM unnest(string_to_array(data->>'materials','、')) WITH ORDINALITY item(material,n)
      WHERE material<>'';
    IF typ='intake' THEN
        DELETE FROM oa_case_party WHERE firm_id=tenant AND case_id=key;
        INSERT INTO oa_case_party
          SELECT tenant,key,role,n,name FROM unnest(ARRAY['client','opponent']) role
          CROSS JOIN LATERAL unnest(string_to_array(data->>role,'、')) WITH ORDINALITY p(name,n);
        IF coalesce(data->>'client','')<>'' THEN extras:=extras-'client'; END IF;
        IF coalesce(data->>'opponent','')<>'' THEN extras:=extras-'opponent'; END IF;
    ELSIF typ='tasks' THEN
        DELETE FROM oa_approval_stage WHERE firm_id=tenant AND task_id=key;
        INSERT INTO oa_approval_stage
          SELECT tenant,key,n-1,stage->>'role',stage->>'name'
          FROM jsonb_array_elements(coalesce(nullif(data->>'stagePlan',''),'[]')::jsonb) WITH ORDINALITY item(stage,n);
        extras:=extras-'stagePlan';
    ELSIF typ='receipts' THEN
        DELETE FROM oa_receipt_allocation WHERE firm_id=tenant AND receipt_id=key;
        INSERT INTO oa_receipt_allocation SELECT tenant,key,n,a->>'contract',(a->>'fee')::numeric,
          (a->>'deposit')::numeric,(a->>'date')::date
          FROM jsonb_array_elements(coalesce(nullif(data->>'allocations',''),'[]')::jsonb) WITH ORDINALITY l(a,n);
        IF FOUND THEN extras:=extras-ARRAY['allocations','used','held']; END IF;
    END IF;
    field_data:=field_data || jsonb_build_object('firm_id',tenant,'id',key,'title',doc->>'title',
      'status',doc->>'status','owner_id',nullif(doc->>'owner',''),'team_id',nullif(doc->>'team',''),
      'case_id',nullif(doc->>'caseId',''),'record_date',doc->>'date','extra_fields',extras);
    SELECT string_agg(format('%I=excluded.%I',c,c),',') INTO columns_to_set FROM
      unnest(ARRAY['title','status','owner_id','team_id','case_id','record_date','extra_fields'] || m.fields) c;
    EXECUTE format('INSERT INTO %1$I SELECT * FROM jsonb_populate_record(NULL::%1$I,$1)
                    ON CONFLICT(firm_id,id) DO UPDATE SET %2$s',m.relation_name,columns_to_set) USING field_data;
    INSERT INTO oa_document_history
      SELECT tenant,key,n,h->>'at',h->>'actor',h->>'by',h->>'action',h->>'note',h->'snapshot',h->'after'
        FROM jsonb_array_elements(doc->'history') WITH ORDINALITY a(h,n)
      ON CONFLICT(firm_id,record_id,position) DO UPDATE SET before_values=excluded.before_values,after_values=excluded.after_values
      WHERE (oa_document_history.before_values,oa_document_history.after_values) IS DISTINCT FROM (excluded.before_values,excluded.after_values);
END $$;

SELECT oa_write_record(firm_id,legacy_document) FROM oa_record WHERE legacy_document IS NOT NULL;
-- Older tasks carry the published definition and submission amount in their snapshots.
-- Rebuild their actual route without consulting the current template version.
WITH legacy AS (
    SELECT t.*,coalesce(nullif(snapshot->>'amount',''),'0')::numeric submitted_amount
    FROM oa_approval_task t WHERE plan ? 'reviewer'
      AND NOT EXISTS(SELECT 1 FROM oa_approval_stage s WHERE (s.firm_id,s.task_id)=(t.firm_id,t.id))
), stages AS (
    SELECT firm_id,id,0 pos,plan->>'reviewer' role,
        CASE WHEN process='受案' THEN '利益冲突复核' ELSE process||'审核' END name FROM legacy
    UNION ALL SELECT firm_id,id,1,plan->>'nextRole',
        CASE WHEN process='受案' THEN '收费依据复核' ELSE '后续复核' END FROM legacy
        WHERE coalesce(plan->>'nextRole','')<>'' AND (plan->>'condition' IS DISTINCT FROM '金额达到阈值'
          OR submitted_amount>=coalesce(nullif(plan->>'threshold',''),'0')::numeric)
    UNION ALL SELECT firm_id,id,1+x.n,x.node->>'role',x.node->>'name' FROM legacy
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(nullif(plan->>'extraStages',''),'[]')::jsonb) WITH ORDINALITY x(node,n)
        WHERE submitted_amount>=coalesce(nullif(x.node->>'threshold',''),'0')::numeric
)
INSERT INTO oa_approval_stage(firm_id,task_id,step_index,role_id,node_name)
SELECT firm_id,id,row_number() OVER (PARTITION BY firm_id,id ORDER BY pos)-1,role,name FROM stages;
UPDATE oa_workspace SET revision=revision+1;
