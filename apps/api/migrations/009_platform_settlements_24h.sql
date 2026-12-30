-- Track platform-collected gateway payments on behalf of shopkeepers & 24-hour payouts

ALTER TABLE shops
  ADD COLUMN IF NOT EXISTS payout_upi_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS payout_account_holder VARCHAR(160),
  ADD COLUMN IF NOT EXISTS payout_bank_account VARCHAR(48),
  ADD COLUMN IF NOT EXISTS payout_bank_ifsc VARCHAR(20);

CREATE TABLE IF NOT EXISTS merchant_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_code VARCHAR(32) NOT NULL UNIQUE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  gross_amount NUMERIC(12, 2) NOT NULL CHECK (gross_amount >= 0),
  platform_fee NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (platform_fee >= 0),
  net_payout_amount NUMERIC(12, 2) NOT NULL CHECK (net_payout_amount >= 0),
  payment_count INTEGER NOT NULL CHECK (payment_count >= 1),
  payout_method VARCHAR(32) NOT NULL DEFAULT 'upi'
    CHECK (payout_method IN ('upi', 'bank_transfer', 'cashfree_payout', 'manual')),
  payout_destination VARCHAR(255) NOT NULL,
  payout_reference VARCHAR(120) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'settled'
    CHECK (status IN ('processing', 'settled', 'failed')),
  notes TEXT,
  settled_by_admin_id UUID REFERENCES shop_users(id) ON DELETE SET NULL,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_merchant_settlements_shop
  ON merchant_settlements(shop_id, settled_at DESC);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS gateway_source VARCHAR(24) NOT NULL DEFAULT 'none'
    CHECK (gateway_source IN ('none', 'platform', 'shop', 'env')),
  ADD COLUMN IF NOT EXISTS settlement_status VARCHAR(24) NOT NULL DEFAULT 'not_applicable'
    CHECK (settlement_status IN ('not_applicable', 'pending', 'processing', 'settled', 'cancelled')),
  ADD COLUMN IF NOT EXISTS settlement_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS settlement_batch_id UUID REFERENCES merchant_settlements(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS settlement_reference VARCHAR(120),
  ADD COLUMN IF NOT EXISTS settlement_note TEXT;

CREATE INDEX IF NOT EXISTS idx_payments_settlement_pending
  ON payments(settlement_status, settlement_due_at)
  WHERE settlement_status = 'pending';

-- Backfill existing verified online gateway payments to pending 24h platform settlement
UPDATE payments
SET gateway_source = 'platform',
    settlement_status = CASE
      WHEN verification_status = 'refunded' THEN 'cancelled'
      WHEN verification_status = 'verified' THEN 'pending'
      ELSE 'not_applicable'
    END,
    settlement_due_at = CASE
      WHEN verification_status = 'verified'
        THEN COALESCE(verification_timestamp, payment_timestamp, updated_at, NOW()) + INTERVAL '24 hours'
      ELSE NULL
    END
WHERE payment_method IN ('razorpay', 'cashfree', 'phonepe', 'paytm')
  AND gateway_source = 'none';
