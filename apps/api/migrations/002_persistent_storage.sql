-- Persistent storage table for deployments with ephemeral local filesystems (e.g. Render free tier).
-- Private customer/Aadhaar documents are ALWAYS stored as AES-256-GCM ciphertext BYTEA, never plaintext.

CREATE TABLE IF NOT EXISTS storage_objects (
  storage_key TEXT PRIMARY KEY,
  kind VARCHAR(32) NOT NULL CHECK (kind IN ('private_encrypted', 'public_asset')),
  content BYTEA NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_storage_objects_kind_created
  ON storage_objects (kind, created_at);
