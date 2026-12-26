-- Reserve a number on approval, keeping issuedNo empty until administrative registration.
SET CONSTRAINTS ALL IMMEDIATE;
CREATE UNIQUE INDEX oa_letter_reserved_number_uq
    ON oa_letter_request (firm_id, (coalesce(extra_fields->>'letterNo',"issuedNo")));
CREATE INDEX oa_attachment_pending_object_idx ON oa_attachment(id) WHERE contents IS NOT NULL;
SET CONSTRAINTS ALL DEFERRED;
