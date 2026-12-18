import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Print Hub — QR-Based Local Printing Platform',
  description:
    'Scan a local print shop QR code, upload documents or Aadhaar cards securely, preview pricing transparently, and collect prints without queues.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
