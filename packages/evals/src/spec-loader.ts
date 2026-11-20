import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { BrokerSpec } from '@ghostledger/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BROKERS_DIR = path.resolve(__dirname, '../../../brokers');

/**
 * Every `brokers/<id>/spec.yaml`, parsed via `BrokerSpec.parse()`.
 * Safety-invariant checks are the caller's choice: drift asserts them
 * before probing live, the offline fixture harness does not need them.
 */
export function loadAllSpecs(): BrokerSpec[] {
  return fs
    .readdirSync(BROKERS_DIR)
    .filter((id) => fs.existsSync(path.join(BROKERS_DIR, id, 'spec.yaml')))
    .map((id) => {
      const raw = fs.readFileSync(path.join(BROKERS_DIR, id, 'spec.yaml'), 'utf8');
      return BrokerSpec.parse(yaml.parse(raw));
    });
}
