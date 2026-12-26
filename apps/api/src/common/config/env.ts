import * as path from 'path';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export type StorageDriver = 'local' | 'database' | 'supabase';

export interface AppEnvConfig {
  nodeEnv: string;
  port: number;
  appPublicUrl: string;
  apiPublicUrl: string;
  corsOrigin: string;
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  fileSigningSecret: string;
  fileEncryptionKeyHex: string;
  storageDriver: StorageDriver;
  privateStorageDir: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseStorageBucket: string;
  maxUploadSizeBytes: number;
  maxPdfPages: number;
  printedFileFallbackDeleteMinutes: number;
  failedOrderRetentionHours: number;
  abandonedOrderRetentionHours: number;
  malwareScannerDriver: 'noop' | 'clamav';
  clamavHost: string;
  clamavPort: number;
  subscriptionPriceInr: number;
  subscriptionTrialDays: number;
  subscriptionDefaultGraceDays: number;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  razorpaySimulatedCheckout: boolean;
  cashfreeAppId?: string;
  cashfreeSecretKey?: string;
  cashfreeWebhookSecret?: string;
  cashfreeEnvironment: 'sandbox' | 'production';
  phonepeClientId?: string;
  phonepeClientSecret?: string;
  phonepeClientVersion: string;
  phonepeWebhookSecret?: string;
  phonepeEnvironment: 'sandbox' | 'production';
  paytmMid?: string;
  paytmMerchantKey?: string;
  paytmWebsite?: string;
  paytmEnvironment: 'sandbox' | 'production';
}

export function getEnvConfig(): AppEnvConfig {
  const storageDir = process.env.PRIVATE_STORAGE_DIR || './storage/private';
  const rawDriver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
  const storageDriver: StorageDriver =
    rawDriver === 'database' || rawDriver === 'supabase' ? rawDriver : 'local';
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 4000),
    appPublicUrl: process.env.APP_PUBLIC_URL || 'http://localhost:3000',
    apiPublicUrl: process.env.API_PUBLIC_URL || 'http://localhost:4000',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    databaseUrl:
      process.env.DATABASE_URL ||
      'postgresql://postgres:postgres@localhost:5432/printhub',
    jwtSecret:
      process.env.JWT_SECRET ||
      'dev-only-change-me-super-secret-jwt-key-32-chars-min',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    fileSigningSecret:
      process.env.FILE_SIGNING_SECRET ||
      'dev-only-change-me-hmac-signing-secret-32-chars',
    fileEncryptionKeyHex:
      process.env.FILE_ENCRYPTION_KEY ||
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    storageDriver,
    privateStorageDir: path.isAbsolute(storageDir)
      ? storageDir
      : path.resolve(process.cwd(), storageDir),
    supabaseUrl: process.env.SUPABASE_URL?.replace(/\/+$/, '') || undefined,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    supabaseStorageBucket:
      process.env.SUPABASE_STORAGE_BUCKET || 'printhub-storage',
    maxUploadSizeBytes: Number(process.env.MAX_UPLOAD_SIZE_MB || 25) * 1024 * 1024,
    maxPdfPages: Number(process.env.MAX_PDF_PAGES || 200),
    printedFileFallbackDeleteMinutes: Number(
      process.env.PRINTED_FILE_FALLBACK_DELETE_MINUTES || 30,
    ),
    failedOrderRetentionHours: Number(
      process.env.FAILED_ORDER_RETENTION_HOURS || 24,
    ),
    abandonedOrderRetentionHours: Number(
      process.env.ABANDONED_ORDER_RETENTION_HOURS || 6,
    ),
    malwareScannerDriver:
      process.env.MALWARE_SCANNER_DRIVER === 'clamav' ? 'clamav' : 'noop',
    clamavHost: process.env.CLAMAV_HOST || '127.0.0.1',
    clamavPort: Number(process.env.CLAMAV_PORT || 3310),
    subscriptionPriceInr: Number(process.env.SUBSCRIPTION_PLAN_PRICE_INR || 199),
    subscriptionTrialDays: Number(process.env.SUBSCRIPTION_TRIAL_DAYS || 15),
    subscriptionDefaultGraceDays: Number(
      process.env.SUBSCRIPTION_DEFAULT_GRACE_DAYS || 5,
    ),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID?.trim() || undefined,
    razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || undefined,
    razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined,
    razorpaySimulatedCheckout:
      process.env.RAZORPAY_SIMULATED_CHECKOUT === 'true' ||
      (process.env.NODE_ENV !== 'production' &&
        process.env.RAZORPAY_SIMULATED_CHECKOUT !== 'false' &&
        (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)),
    cashfreeAppId: process.env.CASHFREE_APP_ID?.trim() || undefined,
    cashfreeSecretKey: process.env.CASHFREE_SECRET_KEY?.trim() || undefined,
    cashfreeWebhookSecret: process.env.CASHFREE_WEBHOOK_SECRET?.trim() || undefined,
    cashfreeEnvironment:
      process.env.CASHFREE_ENV === 'production' ? 'production' : 'sandbox',
    phonepeClientId: process.env.PHONEPE_CLIENT_ID?.trim() || undefined,
    phonepeClientSecret: process.env.PHONEPE_CLIENT_SECRET?.trim() || undefined,
    phonepeClientVersion: process.env.PHONEPE_CLIENT_VERSION?.trim() || '1',
    phonepeWebhookSecret: process.env.PHONEPE_WEBHOOK_SECRET?.trim() || undefined,
    phonepeEnvironment:
      process.env.PHONEPE_ENV === 'production' ? 'production' : 'sandbox',
    paytmMid: process.env.PAYTM_MID?.trim() || undefined,
    paytmMerchantKey: process.env.PAYTM_MERCHANT_KEY?.trim() || undefined,
    paytmWebsite: process.env.PAYTM_WEBSITE?.trim() || undefined,
    paytmEnvironment:
      process.env.PAYTM_ENV === 'production' ? 'production' : 'sandbox',
  };
}
