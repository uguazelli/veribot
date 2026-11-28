CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash bytea NOT NULL,
  permissions text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  CHECK (length(name) BETWEEN 1 AND 80),
  CHECK (cardinality(permissions) > 0)
);

CREATE INDEX api_keys_tenant_created_idx ON api_keys(tenant_id, created_at DESC);
CREATE INDEX api_keys_active_idx ON api_keys(tenant_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE api_key_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  api_key_id uuid REFERENCES api_keys(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('created', 'revoked')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX api_key_events_tenant_date_idx ON api_key_events(tenant_id, occurred_at DESC);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY api_keys_tenant_isolation ON api_keys
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE api_key_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_key_events FORCE ROW LEVEL SECURITY;
CREATE POLICY api_key_events_tenant_isolation ON api_key_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE TABLE client_api_rate_limits (
  bucket_start timestamptz NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('ip', 'key', 'tenant')),
  subject_hash bytea NOT NULL,
  request_count integer NOT NULL,
  PRIMARY KEY (bucket_start, dimension, subject_hash)
);
