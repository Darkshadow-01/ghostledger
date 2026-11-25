import { describe, it, expect } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import { loadBrokerSpec, getBrokersDirectory } from './broker-loader';

/**
 * HARDENING-AUDIT.md P2-7: loadBrokerSpec joined an unsanitized id straight
 * onto the brokers directory, so `?broker=` (and the /broker/[id] and
 * /evidence/[id] segments) could walk out of it. Only files literally named
 * spec.yaml were reachable, but that is still an unsanitized path join on
 * request input — and a malformed id surfaced as an unhandled ZodError/ENOENT
 * 500 instead of a 404.
 *
 * The guard lives in the loader, so every one of its five callers is covered
 * rather than only the dossier route.
 */
describe('loadBrokerSpec path-traversal rejection (P2-7)', () => {
  it('rejects a parent-directory walk', () => {
    expect(loadBrokerSpec('../..')).toBeNull();
    expect(loadBrokerSpec('..')).toBeNull();
    expect(loadBrokerSpec('../../../../etc')).toBeNull();
  });

  it('rejects an id that escapes and comes back (the case that resolves today)', () => {
    expect(loadBrokerSpec('whitepages/../whitepages')).toBeNull();
    expect(loadBrokerSpec('whitepages/../../brokers/whitepages')).toBeNull();
  });

  it('rejects separators, dots and absolute paths', () => {
    expect(loadBrokerSpec('/etc')).toBeNull();
    expect(loadBrokerSpec('whitepages/spec.yaml')).toBeNull();
    expect(loadBrokerSpec('./whitepages')).toBeNull();
    expect(loadBrokerSpec('whitepages\0')).toBeNull();
  });

  it('still loads a legitimate broker id', () => {
    const spec = loadBrokerSpec('whitepages');
    expect(spec).not.toBeNull();
    expect(spec?.id).toBe('whitepages');
  });

  it('returns null for an unknown id instead of throwing', () => {
    expect(loadBrokerSpec('not-a-broker')).toBeNull();
  });

  it('never resolves outside the brokers directory', () => {
    const brokersDir = fs.realpathSync(getBrokersDirectory());
    for (const id of ['../..', 'whitepages/../whitepages', '/etc', '..']) {
      // The loader must refuse before building any path; prove the refusal
      // by checking the joined path would have escaped.
      const joined = path.resolve(brokersDir, id, 'spec.yaml');
      const escapes = !joined.startsWith(brokersDir + path.sep);
      if (escapes) expect(loadBrokerSpec(id)).toBeNull();
    }
  });
});
