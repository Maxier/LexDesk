ALTER TABLE firm_role ADD COLUMN directory_scope text NOT NULL DEFAULT 'self'
    CHECK (directory_scope IN ('self','team','firm'));
