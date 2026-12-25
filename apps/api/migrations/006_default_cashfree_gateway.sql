-- Make Cashfree the default automatic payment gateway for Platform Admin and Shops

ALTER TABLE payment_gateway_configs
  ALTER COLUMN provider SET DEFAULT 'cashfree';

UPDATE payment_gateway_configs
SET provider = 'cashfree',
    updated_at = NOW()
WHERE provider = 'razorpay'
  AND key_id IS NULL
  AND key_secret_enc IS NULL;
