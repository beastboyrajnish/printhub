export type GatewayProvider = 'razorpay' | 'cashfree' | 'phonepe';
export type GatewayEnvironment = 'sandbox' | 'production';

export interface GatewayStatus {
  provider: GatewayProvider;
  environment?: GatewayEnvironment;
  configured: boolean;
  available: boolean;
  isEnabled?: boolean;
  mode: 'live' | 'test_key' | 'simulator' | 'unconfigured';
  source?: 'shop' | 'platform' | 'env' | 'none';
  keyId: string | null;
  webhookConfigured: boolean;
  simulatorEnabled?: boolean;
  supportsAutomaticVerification: boolean;
  supportsAutomaticRefund: boolean;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
    Cashfree?: (config: { mode: 'sandbox' | 'production' }) => {
      checkout: (options: {
        paymentSessionId: string;
        redirectTarget?: '_modal' | '_self' | '_blank';
      }) => Promise<{ error?: { message?: string }; redirect?: boolean; paymentDetails?: unknown }>;
    };
  }
}

let rzpScriptPromise: Promise<void> | null = null;
let cfScriptPromise: Promise<void> | null = null;

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay requires browser context.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (!rzpScriptPromise) {
    rzpScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        rzpScriptPromise = null;
        reject(new Error('Unable to load Razorpay Checkout script.'));
      };
      document.body.appendChild(script);
    });
  }
  return rzpScriptPromise;
}

export function loadCashfreeCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Cashfree requires browser context.'));
  }
  if (window.Cashfree) {
    return Promise.resolve();
  }
  if (!cfScriptPromise) {
    cfScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        cfScriptPromise = null;
        reject(new Error('Unable to load Cashfree JS SDK v3.'));
      };
      document.body.appendChild(script);
    });
  }
  return cfScriptPromise;
}

export async function openRazorpayCheckoutModal(params: {
  keyId: string;
  amountPaise: number;
  gatewayOrderId: string;
  name: string;
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
  onSuccess: (res: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) => void | Promise<void>;
  onDismiss?: () => void;
}): Promise<void> {
  await loadRazorpayCheckoutScript();
  if (!window.Razorpay) {
    throw new Error('Razorpay SDK unavailable.');
  }
  const rzp = new window.Razorpay({
    key: params.keyId,
    amount: params.amountPaise,
    currency: 'INR',
    name: params.name,
    description: params.description,
    order_id: params.gatewayOrderId,
    prefill: params.prefill,
    theme: { color: '#2563EB' },
    handler: params.onSuccess,
    modal: {
      ondismiss: params.onDismiss,
    },
  });
  rzp.open();
}

export async function openCashfreeCheckoutModal(params: {
  environment: GatewayEnvironment;
  paymentSessionId: string;
  onComplete: () => void | Promise<void>;
}): Promise<void> {
  await loadCashfreeCheckoutScript();
  if (!window.Cashfree) {
    throw new Error('Cashfree SDK unavailable.');
  }
  const cashfree = window.Cashfree({
    mode: params.environment === 'production' ? 'production' : 'sandbox',
  });
  const result = await cashfree.checkout({
    paymentSessionId: params.paymentSessionId,
    redirectTarget: '_modal',
  });
  if (result?.error) {
    throw new Error(result.error.message || 'Cashfree checkout cancelled or failed.');
  }
  await params.onComplete();
}
