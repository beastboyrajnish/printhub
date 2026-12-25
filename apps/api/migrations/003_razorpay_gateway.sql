-- Automatic Razorpay Payment Gateway support for Customer Orders, Shopkeeper Subscriptions, Webhooks & Auto-Refunds

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay'));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay'));

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS gateway_order_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS gateway_payment_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS gateway_refund_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS gateway_signature VARCHAR(160),
  ADD COLUMN IF NOT EXISTS gateway_payload JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_payments_gateway_order_id
  ON payments(gateway_order_id) WHERE gateway_order_id IS NOT NULL;

ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS provider_name VARCHAR(48) NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS gateway_order_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS gateway_payment_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS gateway_signature VARCHAR(160);

CREATE TABLE IF NOT EXISTS payment_gateway_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(48) NOT NULL,
  event_id VARCHAR(160) NOT NULL UNIQUE,
  event_type VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_gateway_events_processed
  ON payment_gateway_events(processed_at DESC);
