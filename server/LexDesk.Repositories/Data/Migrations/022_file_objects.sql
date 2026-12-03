ALTER TABLE oa_attachment ALTER COLUMN contents DROP NOT NULL,
    ADD COLUMN object_key text, ADD COLUMN stamp_record text, ADD COLUMN stamp_source uuid REFERENCES oa_attachment(id),
    ADD COLUMN seal_image_key text,
    ADD CHECK ((contents IS NULL) <> (object_key IS NULL));
ALTER TABLE oa_import_batch ALTER COLUMN source_file DROP NOT NULL, ADD COLUMN object_key text,
    ADD CHECK ((source_file IS NULL) <> (object_key IS NULL));
ALTER TABLE oa_document_conversion DROP CONSTRAINT oa_document_conversion_check, ADD COLUMN object_key text,
    ADD CHECK (num_nonnulls(contents,object_key,error)=1);
