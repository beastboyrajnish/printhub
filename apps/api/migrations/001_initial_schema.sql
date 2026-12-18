-- Print Hub PostgreSQL Initial Schema Migration (001_initial_schema.sql)
-- Normalized schema for Print Hub SaaS Platform

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. shops
CREATE TABLE IF NOT EXISTS shops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  address TEXT NOT NULL,
  city VARCHAR(100) NOT NULL DEFAULT '',
  contact_phone VARCHAR(30) NOT NULL,
  contact_email VARCHAR(160),
  logo_storage_key VARCHAR(255),
  brand_color VARCHAR(16) NOT NULL DEFAULT '#2563EB',
  upi_id VARCHAR(120),
  upi_qr_storage_key VARCHAR(255),
  status VARCHAR(32) NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification', 'active', 'suspended')),
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  acceptance_mode VARCHAR(16) NOT NULL DEFAULT 'manual'
    CHECK (acceptance_mode IN ('manual', 'auto')),
  cash_policy VARCHAR(24) NOT NULL DEFAULT 'at_pickup'
    CHECK (cash_policy IN ('before_printing', 'at_pickup')),
  printing_control_state VARCHAR(24) NOT NULL DEFAULT 'running'
    CHECK (printing_control_state IN ('running', 'paused', 'emergency_stopped')),
  sound_alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shops_slug ON shops(slug);
CREATE INDEX IF NOT EXISTS idx_shops_status ON shops(status);

-- 2. shop_users (Shopkeeper, Staff, Platform Admin)
CREATE TABLE IF NOT EXISTS shop_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID REFERENCES shops(id) ON DELETE CASCADE,
  email VARCHAR(180) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  phone VARCHAR(30),
  role VARCHAR(24) NOT NULL
    CHECK (role IN ('shopkeeper', 'staff', 'admin')),
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_user_shop_binding CHECK (
    (role = 'admin' AND shop_id IS NULL) OR
    (role IN ('shopkeeper', 'staff') AND shop_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_shop_users_shop_id ON shop_users(shop_id);
CREATE INDEX IF NOT EXISTS idx_shop_users_role ON shop_users(role);

-- 3. customers_or_guest_sessions (No mandatory registration)
CREATE TABLE IF NOT EXISTS customers_or_guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  session_token_hash VARCHAR(128) NOT NULL UNIQUE,
  display_name VARCHAR(100),
  phone_last4 VARCHAR(8),
  user_agent VARCHAR(255),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guest_sessions_shop_id ON customers_or_guest_sessions(shop_id);

-- 4. shop_pricing (Per-shop configurable pricing, zero global hardcoding)
CREATE TABLE IF NOT EXISTS shop_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE,
  currency VARCHAR(8) NOT NULL DEFAULT 'INR',
  rate_a4_bw NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (rate_a4_bw >= 0),
  rate_a4_color NUMERIC(10, 2) NOT NULL DEFAULT 10.00 CHECK (rate_a4_color >= 0),
  double_sided_discount_per_page NUMERIC(10, 2) NOT NULL DEFAULT 0.50 CHECK (double_sided_discount_per_page >= 0),
  double_sided_multiplier NUMERIC(6, 3) NOT NULL DEFAULT 1.000 CHECK (double_sided_multiplier > 0),
  other_paper_rates JSONB NOT NULL DEFAULT '{
    "A3": {"bw": 5.00, "color": 20.00},
    "Legal": {"bw": 3.00, "color": 12.00},
    "Letter": {"bw": 2.00, "color": 10.00},
    "Photo4x6": {"bw": 15.00, "color": 30.00}
  }'::jsonb,
  template_rates JSONB NOT NULL DEFAULT '{
    "normal": 0.00,
    "aadhaar": 20.00,
    "pan": 20.00,
    "id_card": 25.00,
    "passport_photo": 40.00
  }'::jsonb,
  bulk_rules JSONB NOT NULL DEFAULT '[
    {"minPages": 50, "discountPercent": 10},
    {"minPages": 200, "discountPercent": 15}
  ]'::jsonb,
  additional_copy_discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0.00 CHECK (additional_copy_discount_percent >= 0 AND additional_copy_discount_percent <= 100),
  minimum_order_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (minimum_order_amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. devices (Windows Local Agent devices)
CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  device_name VARCHAR(120) NOT NULL,
  machine_id VARCHAR(160),
  os_info VARCHAR(160),
  agent_version VARCHAR(40),
  pairing_code_hash VARCHAR(128),
  pairing_expires_at TIMESTAMPTZ,
  device_secret_hash VARCHAR(128),
  status VARCHAR(24) NOT NULL DEFAULT 'pending_pairing'
    CHECK (status IN ('pending_pairing', 'online', 'offline', 'revoked')),
  auto_start_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_shop_id ON devices(shop_id);
CREATE INDEX IF NOT EXISTS idx_devices_status ON devices(status);

-- 6. printers
CREATE TABLE IF NOT EXISTS printers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  external_printer_id VARCHAR(200) NOT NULL,
  name VARCHAR(160) NOT NULL,
  connection_type VARCHAR(24) NOT NULL DEFAULT 'usb'
    CHECK (connection_type IN ('usb', 'lan', 'wifi', 'manual')),
  driver_name VARCHAR(160),
  port_name VARCHAR(160),
  status VARCHAR(24) NOT NULL DEFAULT 'unknown'
    CHECK (status IN ('online', 'offline', 'busy', 'error', 'unknown')),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  queue_depth INTEGER NOT NULL DEFAULT 0 CHECK (queue_depth >= 0),
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shop_id, external_printer_id)
);

CREATE INDEX IF NOT EXISTS idx_printers_shop_id ON printers(shop_id);
CREATE INDEX IF NOT EXISTS idx_printers_status ON printers(status);

-- 7. printer_capabilities
CREATE TABLE IF NOT EXISTS printer_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  printer_id UUID NOT NULL UNIQUE REFERENCES printers(id) ON DELETE CASCADE,
  supports_color BOOLEAN NOT NULL DEFAULT FALSE,
  supports_bw BOOLEAN NOT NULL DEFAULT TRUE,
  supports_duplex BOOLEAN NOT NULL DEFAULT FALSE,
  paper_sizes TEXT[] NOT NULL DEFAULT ARRAY['A4'],
  max_dpi INTEGER NOT NULL DEFAULT 600,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. orders
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code VARCHAR(32) NOT NULL UNIQUE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  guest_session_id UUID REFERENCES customers_or_guest_sessions(id) ON DELETE SET NULL,
  tracking_token_hash VARCHAR(128) NOT NULL UNIQUE,
  customer_label VARCHAR(100) NOT NULL DEFAULT 'Walk-in Customer',
  status VARCHAR(40) NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending',
      'awaiting_payment_verification',
      'accepted',
      'queued',
      'printing',
      'printed',
      'ready_for_pickup',
      'collected',
      'rejected',
      'cancelled',
      'payment_pending',
      'refund_pending',
      'print_failed',
      'expired'
    )),
  acceptance_mode VARCHAR(16) NOT NULL DEFAULT 'manual'
    CHECK (acceptance_mode IN ('manual', 'auto')),
  assigned_staff_id UUID REFERENCES shop_users(id) ON DELETE SET NULL,
  selected_printer_id UUID REFERENCES printers(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  customer_note TEXT,
  total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount >= 0),
  platform_fee NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (platform_fee = 0.00),
  price_breakdown JSONB NOT NULL,
  payment_method VARCHAR(16) NOT NULL CHECK (payment_method IN ('upi', 'cash')),
  payment_status VARCHAR(24) NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'reported', 'verified', 'rejected', 'refund_pending', 'refunded')),
  accepted_at TIMESTAMPTZ,
  printed_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  collected_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_shop_id_status ON orders(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_order_code ON orders(order_code);

-- 9. order_items
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  template_type VARCHAR(24) NOT NULL DEFAULT 'normal'
    CHECK (template_type IN ('normal', 'aadhaar', 'pan', 'id_card', 'passport_photo')),
  display_name VARCHAR(180) NOT NULL,
  page_count INTEGER NOT NULL CHECK (page_count >= 1),
  effective_pages INTEGER NOT NULL CHECK (effective_pages >= 1),
  item_price NUMERIC(10, 2) NOT NULL CHECK (item_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

-- 10. order_files (Encrypted private file references; zero sensitive Aadhaar text stored)
CREATE TABLE IF NOT EXISTS order_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  file_role VARCHAR(24) NOT NULL DEFAULT 'source'
    CHECK (file_role IN ('source', 'aadhaar_front', 'aadhaar_back', 'print_ready_pdf')),
  storage_key VARCHAR(255) NOT NULL UNIQUE,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  sha256_hash VARCHAR(64) NOT NULL,
  iv_hex VARCHAR(32) NOT NULL,
  auth_tag_hex VARCHAR(32) NOT NULL,
  is_sensitive_aadhaar BOOLEAN NOT NULL DEFAULT FALSE,
  scan_status VARCHAR(24) NOT NULL DEFAULT 'clean'
    CHECK (scan_status IN ('pending', 'clean', 'quarantined')),
  delete_after TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  deletion_reason VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_files_order_item_id ON order_files(order_item_id);
CREATE INDEX IF NOT EXISTS idx_order_files_delete_after ON order_files(delete_after) WHERE deleted_at IS NULL;

-- 11. print_settings
CREATE TABLE IF NOT EXISTS print_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 1 AND copies <= 500),
  paper_size VARCHAR(24) NOT NULL DEFAULT 'A4',
  color_mode VARCHAR(12) NOT NULL DEFAULT 'bw' CHECK (color_mode IN ('bw', 'color')),
  duplex VARCHAR(12) NOT NULL DEFAULT 'single' CHECK (duplex IN ('single', 'double')),
  selected_pages VARCHAR(255) NOT NULL DEFAULT 'all',
  rotations JSONB NOT NULL DEFAULT '{}'::jsonb,
  crop_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  page_order INTEGER[],
  aadhaar_layout JSONB NOT NULL DEFAULT '{}'::jsonb,
  aadhaar_masked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. payments
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  payment_method VARCHAR(16) NOT NULL CHECK (payment_method IN ('upi', 'cash')),
  cash_rule VARCHAR(24) CHECK (cash_rule IN ('before_printing', 'at_pickup')),
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unpaid'
    CHECK (verification_status IN ('unpaid', 'reported', 'verified', 'rejected', 'refund_pending', 'refunded')),
  provider_name VARCHAR(48) NOT NULL DEFAULT 'static_upi_qr',
  provider_reference VARCHAR(120),
  customer_reference VARCHAR(120),
  payment_timestamp TIMESTAMPTZ,
  verification_timestamp TIMESTAMPTZ,
  verified_by_user_id UUID REFERENCES shop_users(id) ON DELETE SET NULL,
  verification_note TEXT,
  refund_instructions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_shop_id_status ON payments(shop_id, verification_status);

-- 13. print_jobs
CREATE TABLE IF NOT EXISTS print_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_uid VARCHAR(80) NOT NULL UNIQUE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  printer_id UUID REFERENCES printers(id) ON DELETE SET NULL,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'dispatched', 'printing', 'completed', 'failed', 'paused', 'cancelled')),
  dispatch_mode VARCHAR(16) NOT NULL DEFAULT 'local_agent'
    CHECK (dispatch_mode IN ('local_agent', 'manual')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  spooler_job_id VARCHAR(80),
  error_message TEXT,
  dispatched_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_print_jobs_shop_status ON print_jobs(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_print_jobs_order_id ON print_jobs(order_id);

-- 14. print_job_events
CREATE TABLE IF NOT EXISTS print_job_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  print_job_id UUID NOT NULL REFERENCES print_jobs(id) ON DELETE CASCADE,
  event_type VARCHAR(48) NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_print_job_events_job_id ON print_job_events(print_job_id);

-- 15. subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE,
  plan_code VARCHAR(48) NOT NULL DEFAULT 'shop_monthly_199',
  monthly_price_inr NUMERIC(10, 2) NOT NULL DEFAULT 199.00,
  status VARCHAR(24) NOT NULL DEFAULT 'trial'
    CHECK (status IN ('trial', 'active', 'grace_period', 'suspended', 'cancelled')),
  trial_starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  trial_ends_at TIMESTAMPTZ NOT NULL,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  grace_period_days INTEGER NOT NULL DEFAULT 5 CHECK (grace_period_days >= 0),
  grace_ends_at TIMESTAMPTZ,
  last_reminder_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);

-- 15b. subscription_payments
CREATE TABLE IF NOT EXISTS subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  amount_inr NUMERIC(10, 2) NOT NULL CHECK (amount_inr >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'paid'
    CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  payment_reference VARCHAR(120),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_payments_shop_id ON subscription_payments(shop_id);

-- 16. notifications
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID REFERENCES shops(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  user_id UUID REFERENCES shop_users(id) ON DELETE CASCADE,
  channel VARCHAR(24) NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'desktop', 'customer_web')),
  severity VARCHAR(16) NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'success', 'warning', 'error')),
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_shop_unread ON notifications(shop_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_order_id ON notifications(order_id);

-- 17. audit_logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type VARCHAR(24) NOT NULL CHECK (actor_type IN ('customer_guest', 'shopkeeper', 'staff', 'admin', 'local_agent', 'system')),
  actor_id VARCHAR(120),
  shop_id UUID REFERENCES shops(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(48) NOT NULL,
  resource_id VARCHAR(120),
  ip_address VARCHAR(64),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_id ON audit_logs(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

-- 18. complaints (Customer complaints & payment disputes for Admin Panel)
CREATE TABLE IF NOT EXISTS complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  order_code VARCHAR(32),
  category VARCHAR(48) NOT NULL DEFAULT 'payment_dispute'
    CHECK (category IN ('payment_dispute', 'print_quality', 'delay', 'refund', 'privacy', 'other')),
  description TEXT NOT NULL,
  contact_info VARCHAR(120),
  status VARCHAR(24) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
  admin_notes TEXT,
  resolved_by_user_id UUID REFERENCES shop_users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status, created_at DESC);
