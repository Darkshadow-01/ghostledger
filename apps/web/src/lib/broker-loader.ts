import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { BrokerSpec } from '@ghostledger/core';

export function getBrokersDirectory(): string {
  // Works from monorepo apps/web
  return path.resolve(process.cwd(), '../../brokers');
}

export function loadAllBrokerSpecs(): BrokerSpec[] {
  const brokersDir = getBrokersDirectory();
  // Every brokers/<id>/spec.yaml — no hardcoded list to drift.
  const brokerIds = fs
    .readdirSync(brokersDir)
    .filter((id) => fs.existsSync(path.join(brokersDir, id, 'spec.yaml')));
  const specs: BrokerSpec[] = [];

  for (const id of brokerIds) {
    const specPath = path.join(brokersDir, id, 'spec.yaml');
    if (fs.existsSync(specPath)) {
      const raw = fs.readFileSync(specPath, 'utf-8');
      const parsed = yaml.parse(raw);
      specs.push(BrokerSpec.parse(parsed));
    }
  }

  return specs;
}

export function loadBrokerSpec(id: string): BrokerSpec | null {
  const brokersDir = getBrokersDirectory();
  const specPath = path.join(brokersDir, id, 'spec.yaml');
  if (!fs.existsSync(specPath)) return null;
  const raw = fs.readFileSync(specPath, 'utf-8');
  return BrokerSpec.parse(yaml.parse(raw));
}
