-- In-app encrypted Razorpay gateway configuration for Platform Admin and individual Shopkeepers.
-- Key secrets and webhook secrets are stored strictly as AES-256-GCM encrypted BYTEA.

CREATE TABLE IF NOT EXISTS payment_gateway_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope VARCHAR(24) NOT NULL CHECK (scope IN ('platform', 'shop')),
  shop_id UUID REFERENCES shops(id) ON DELETE CASCADE,
  provider VARCHAR(32) NOT NULL DEFAULT 'razorpay' CHECK (provider = 'razorpay'),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  simulator_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  key_id VARCHAR(120),
  key_secret_enc BYTEA,
  key_secret_iv VARCHAR(32),
  key_secret_tag VARCHAR(32),
  webhook_secret_enc BYTEA,
  webhook_secret_iv VARCHAR(32),
  webhook_secret_tag VARCHAR(32),
  updated_by_user_id UUID REFERENCES shop_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_gateway_scope CHECK (
    (scope = 'platform' AND shop_id IS NULL) OR
    (scope = 'shop' AND shop_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gateway_platform
  ON payment_gateway_configs (scope) WHERE scope = 'platform';

CREATE UNIQUE INDEX IF NOT EXISTS uq_gateway_shop
  ON payment_gateway_configs (shop_id) WHERE scope = 'shop';
