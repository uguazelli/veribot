ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS admin_user_events (
  id bigserial PRIMARY KEY,
  actor_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  target_id uuid NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE admin_user_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_user_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admin_user_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
