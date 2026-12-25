export interface GatewayStatus {
  provider: 'razorpay';
  configured: boolean;
  available: boolean;
  mode: 'live' | 'test_key' | 'simulator' | 'unconfigured';
  keyId: string | null;
  webhookConfigured: boolean;
  supportsAutomaticVerification: boolean;
  supportsAutomaticRefund: boolean;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

let scriptPromise: Promise<void> | null = null;

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay requires browser context.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('Unable to load Razorpay Checkout script.'));
      };
      document.body.appendChild(script);
    });
  }
  return scriptPromise;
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
