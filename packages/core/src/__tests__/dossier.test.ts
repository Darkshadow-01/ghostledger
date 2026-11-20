import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Vault } from '../vault.js';
import { BrokerSpec } from '../schemas/broker-spec.js';
import { buildDossierModel, renderDossierHtml } from '../dossier.js';

/**
 * Legal evidence dossier model: chronological proof (exposure → submission →
 * audit history), hash-chain verification status, and the statutory notice
 * appended only when the record is overdue.
 */
describe('Legal evidence dossier', () => {
  let tempDir: string;
  let vault: Vault;
  const testPass = 'CorrectHorseBatteryStaple123!';
  const NOW = 1_800_000_000_000;
  const DAY = 86_400_000;

  const spec = BrokerSpec.parse({
    id: 'spokeo',
    name: 'Spokeo',
    url_base: 'https://www.spokeo.com',
    opt_out_type: 'web_form',
    found_if: { selector: '.listing-card', description: 'listing marker' },
    search_flow: [{ action: 'screenshot', selector: 'body', description: 'capture' }],
    opt_out_flow: [
      {
        action: 'pause_for_human',
        reason: 'final_submit',
        instruction: 'Review the removal form and submit it yourself.',
      },
    ],
  });

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `ghostledger-dossier-test-${crypto.randomBytes(8).toString('hex')}`);
    vault = new Vault({ vaultDir: tempDir });
    await vault.unlock(testPass);
    vault.saveProfile({
      name_first: 'Ada',
      name_last: 'Example',
      email: 'ada@example.com',
    });
  });

  afterEach(() => {
    vault.lock();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  /** PII-free evidence file: {uuid}-{kind}.png under the vault screenshots dir. */
  function writeScreenshot(fileName: string): string {
    const dir = path.join(tempDir, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, fileName);
    fs.writeFileSync(full, `png-bytes-${fileName}`);
    return full;
  }

  function seedOverdueReappeared(): void {
    const found = vault.updateBrokerState('spokeo', 'found');
    vault.addEvidence(found.id, 'before_scan', writeScreenshot(`${found.id}-before_scan.png`));
    const submitted = vault.updateBrokerState('spokeo', 'submitted', undefined, NOW - DAY);
    vault.addEvidence(submitted.id, 'after_submit', writeScreenshot(`${submitted.id}-after_submit.png`));
    vault.updateBrokerState('spokeo', 'reappeared');
  }

  it('builds chronological proof sections with sha256, chain status, and overdue notice', () => {
    seedOverdueReappeared();
    const model = buildDossierModel(vault, spec, NOW);

    expect(model.brokerId).toBe('spokeo');
    expect(model.chainOk).toBe(true);
    expect(model.tipHash).toMatch(/^[0-9a-f]{64}$/);

    const kinds = model.sections.map((s) => s.kind);
    expect(kinds).toEqual(['exposure', 'submission', 'audit', 'chain', 'notice']);

    // Exposure carries the before-scan hash; submission the after-submit hash.
    const exposure = model.sections[0]!;
    expect(exposure.at).toBe(model.sections.find((s) => s.kind === 'exposure')?.at);
    expect(exposure.lines.join('\n')).toMatch(/[0-9a-f]{64}/);
    const submission = model.sections[1]!;
    expect(submission.lines.join('\n')).toMatch(/[0-9a-f]{64}/);

    // Audit history is chronological and only for this broker.
    const audit = model.sections.find((s) => s.kind === 'audit')!;
    expect(audit.lines.length).toBeGreaterThanOrEqual(3);

    // Statutory notice appended because reappeared + overdue (NOW - DAY).
    const notice = model.sections.find((s) => s.kind === 'notice')!;
    expect(notice.lines.join('\n')).toContain('1798.105');
  });

  it('omits the notice section when the record is not overdue', () => {
    const found = vault.updateBrokerState('spokeo', 'found');
    vault.updateBrokerState('spokeo', 'submitted', undefined, NOW + DAY); // not yet due
    const model = buildDossierModel(vault, spec, NOW);
    expect(model.sections.map((s) => s.kind)).toEqual(['exposure', 'submission', 'audit', 'chain']);
    expect(found.broker_id).toBe('spokeo');
  });

  it('throws when no record exists for the broker', () => {
    expect(() => buildDossierModel(vault, spec, NOW)).toThrow(/no record/i);
  });

  it('renders HTML containing the broker name and chain tip hash', () => {
    seedOverdueReappeared();
    const html = renderDossierHtml(buildDossierModel(vault, spec, NOW));
    expect(html).toContain('Spokeo');
    expect(html).toMatch(/<html/i);
    // Tip hash appears in the rendered proof.
    const model = buildDossierModel(vault, spec, NOW);
    expect(html).toContain(model.tipHash);
  });
});
