-- Add PhonePe PG v2 support alongside Cashfree and Razorpay

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay', 'cashfree', 'phonepe'));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_payment_method_check
  CHECK (payment_method IN ('upi', 'cash', 'razorpay', 'cashfree', 'phonepe'));

ALTER TABLE payment_gateway_configs DROP CONSTRAINT IF EXISTS payment_gateway_configs_provider_check;
ALTER TABLE payment_gateway_configs
  ADD CONSTRAINT payment_gateway_configs_provider_check
  CHECK (provider IN ('razorpay', 'cashfree', 'phonepe'));
