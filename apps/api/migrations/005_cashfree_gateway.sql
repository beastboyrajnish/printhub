-- Add Cashfree PG support alongside Razorpay for Customer Orders, Subscriptions, Webhooks & Auto-Refunds

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay', 'cashfree'));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay', 'cashfree'));

ALTER TABLE payment_gateway_configs DROP CONSTRAINT IF EXISTS payment_gateway_configs_provider_check;
ALTER TABLE payment_gateway_configs
  ADD CONSTRAINT payment_gateway_configs_provider_check
  CHECK (provider IN ('razorpay', 'cashfree'));

ALTER TABLE payment_gateway_configs
  ADD COLUMN IF NOT EXISTS environment VARCHAR(16) NOT NULL DEFAULT 'sandbox'
  CHECK (environment IN ('sandbox', 'production'));
