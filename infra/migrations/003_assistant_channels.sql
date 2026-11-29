ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS active_channel text
    CHECK (active_channel IN ('chatwoot', 'direct_api')),
  ADD COLUMN IF NOT EXISTS connection_revision integer NOT NULL DEFAULT 0;

UPDATE tenants t
SET active_channel = 'chatwoot'
WHERE t.active_channel IS NULL
  AND EXISTS (
    SELECT 1
    FROM integrations i
    WHERE i.tenant_id = t.id
      AND i.provider = 'chatwoot'
      AND i.status = 'connected'
      AND coalesce(i.config->>'accountId', '') <> ''
  );

CREATE TABLE IF NOT EXISTS token_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reserved_tokens integer NOT NULL CHECK (reserved_tokens > 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'settled', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  settled_at timestamptz
);

CREATE INDEX IF NOT EXISTS token_reservations_active_tenant_idx
  ON token_reservations(tenant_id, created_at)
  WHERE status = 'reserved';

CREATE TABLE IF NOT EXISTS direct_api_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  message_id uuid NOT NULL,
  request_hash bytea NOT NULL,
  input_content text NOT NULL,
  reply text,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'answered', 'needs_human', 'failed')),
  usage_tokens integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (tenant_id, message_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS direct_api_replies_one_processing_turn_idx
  ON direct_api_replies(tenant_id, conversation_id)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS direct_api_replies_history_idx
  ON direct_api_replies(tenant_id, conversation_id, created_at DESC)
  WHERE status IN ('answered', 'needs_human');

ALTER TABLE token_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_api_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE token_reservations FORCE ROW LEVEL SECURITY;
ALTER TABLE direct_api_replies FORCE ROW LEVEL SECURITY;

CREATE POLICY token_reservations_tenant_isolation ON token_reservations
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY direct_api_replies_tenant_isolation ON direct_api_replies
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
