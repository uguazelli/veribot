ALTER TABLE password_tokens ADD COLUMN IF NOT EXISTS proposed_email text;
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_start timestamptz NOT NULL,
  subject_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket_start, subject_hash)
);
