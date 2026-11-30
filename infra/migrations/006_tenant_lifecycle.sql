ALTER TABLE tenants ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS purge_status text NOT NULL DEFAULT 'none'
  CHECK (purge_status IN ('none', 'pending', 'failed'));
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS purge_error text;
CREATE INDEX IF NOT EXISTS tenants_lifecycle_idx ON tenants(archived_at, active, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_normalized_uidx ON users(lower(email));

CREATE TABLE IF NOT EXISTS admin_tenant_events (
  id bigserial PRIMARY KEY,
  actor_id uuid NOT NULL,
  tenant_id uuid,
  tenant_name text NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE admin_tenant_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_tenant_events FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_tenant_events_admin_only ON admin_tenant_events
  USING (current_setting('app.auth_lookup', true) = 'on')
  WITH CHECK (current_setting('app.auth_lookup', true) = 'on');
