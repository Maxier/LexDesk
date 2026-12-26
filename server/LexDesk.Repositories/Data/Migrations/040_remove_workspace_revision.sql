-- Business writes operate on the current records in their transaction.
-- Keep the firm row, serial allocation, inbox delivery and command history.
ALTER TABLE oa_workspace DROP COLUMN IF EXISTS revision;
