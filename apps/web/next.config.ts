import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  // Never advertise the framework on the wire (HARDENING-AUDIT.md P1-6).
  poweredByHeader: false,
  // Security headers (CSP + nosniff/frame/referrer/permissions) are set in
  // src/middleware.ts — the CSP needs a per-request nonce, which static
  // headers() cannot produce.
  serverExternalPackages: [
    'better-sqlite3-multiple-ciphers',
    'argon2',
    'playwright',
    'playwright-core',
  ],
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : [config.externals]),
        'better-sqlite3-multiple-ciphers',
        'argon2',
        'playwright',
        'playwright-core',
      ];
    }
    return config;
  },
};

export default nextConfig;
