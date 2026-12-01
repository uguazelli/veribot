CREATE TABLE bot_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('chatwoot', 'direct_api', 'chatwoot_setup')),
  correlation_key text NOT NULL,
  request_id text,
  account_id text,
  conversation_id text,
  message_id text,
  inbox_id text,
  status text NOT NULL DEFAULT 'received',
  reply text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (tenant_id, channel, correlation_key),
  UNIQUE (tenant_id, id)
);

CREATE INDEX bot_activities_recent_idx ON bot_activities (tenant_id, created_at DESC, id DESC);
CREATE INDEX bot_activities_expiry_idx ON bot_activities (tenant_id, expires_at);

CREATE TABLE bot_activity_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  event_key text NOT NULL,
  stage text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES bot_activities (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, activity_id, event_key)
);

CREATE INDEX bot_activity_events_order_idx ON bot_activity_events (tenant_id, activity_id, id);

CREATE TABLE bot_activity_access_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES bot_activities (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE bot_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_activities FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_activities_tenant ON bot_activities
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE bot_activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_activity_events FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_activity_events_tenant ON bot_activity_events
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE bot_activity_access_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_activity_access_events FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_activity_access_events_admin ON bot_activity_access_events
  USING (tenant_id::text = current_setting('app.tenant_id', true) AND current_setting('app.auth_lookup', true) = 'on')
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true) AND current_setting('app.auth_lookup', true) = 'on');
