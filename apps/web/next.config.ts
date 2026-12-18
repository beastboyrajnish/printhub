import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@printhub/shared'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
