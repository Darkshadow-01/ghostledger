import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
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

export default function phaseConfig(phase: string): NextConfig {
  // `next dev` and `next build`/`next start` default to the same `.next`
  // dir: starting dev wipes the production build, and turbo's cached
  // `.next/**` restore re-poisons it (observed twice — 30 e2e 500s).
  // Dev gets its own dir; build/start keep `.next`.
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return { ...nextConfig, distDir: '.next-dev' };
  }
  return nextConfig;
}
