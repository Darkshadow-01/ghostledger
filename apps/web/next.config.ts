import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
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
