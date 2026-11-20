import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { BrokerSpec } from '@ghostledger/core';

/**
 * The opt-out URL recorded in the Phase C inspection report must be what the
 * specs declare — runner and drift used to guess `${url_base}/optout`, which
 * is wrong for 6 of the 7 new brokers (intelius /opt-out, truepeoplesearch
 * /removal, mylife /privacy/, ...). Fixture rewrite maps are hostname-based
 * and path-blind, so this report-vs-spec comparison is the only check.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const BROKERS_DIR = path.join(REPO_ROOT, 'brokers');
const REPORT_PATH = path.join(REPO_ROOT, 'fixtures/inspect/inspection-report-phasec.json');

interface InspectionEntry {
  broker_id: string;
  opt_out_url: string;
}

function loadSpec(brokerId: string) {
  const raw = fs.readFileSync(path.join(BROKERS_DIR, brokerId, 'spec.yaml'), 'utf8');
  return BrokerSpec.parse(yaml.parse(raw));
}

describe('opt_out_url: specs match the recorded inspection (no guessed /optout)', () => {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8')) as InspectionEntry[];
  // radaris/peekyou were dropped in Phase C — only entries with a spec count.
  const withSpec = report.filter((e) =>
    fs.existsSync(path.join(BROKERS_DIR, e.broker_id, 'spec.yaml')),
  );

  it('covers all 7 new Phase C brokers', () => {
    expect(withSpec.map((e) => e.broker_id).sort()).toEqual(
      [
        'fastpeoplesearch',
        'intelius',
        'mylife',
        'peoplefinders',
        'peoplelooker',
        'truepeoplesearch',
        'ussearch',
      ].sort(),
    );
  });

  for (const entry of withSpec) {
    it(`${entry.broker_id}/spec.yaml declares the inspected opt_out_url`, () => {
      expect(loadSpec(entry.broker_id).opt_out_url).toBe(entry.opt_out_url);
    });
  }

  it('schema accepts an optional opt_out_url and rejects a non-URL', () => {
    const base = {
      id: 'schema-check',
      name: 'Schema Check',
      url_base: 'https://www.schema-check.example',
      opt_out_type: 'web_form',
      search_flow: [{ action: 'wait', selector: 'h1', description: 'wait' }],
      opt_out_flow: [
        {
          action: 'pause_for_human',
          reason: 'final_submit',
          instruction: 'Review and click submit yourself.',
        },
      ],
    };
    expect(
      BrokerSpec.parse({ ...base, opt_out_url: 'https://www.schema-check.example/opt-out' })
        .opt_out_url,
    ).toBe('https://www.schema-check.example/opt-out');
    expect(() => BrokerSpec.parse({ ...base, opt_out_url: 'not-a-url' })).toThrow();
  });
});
