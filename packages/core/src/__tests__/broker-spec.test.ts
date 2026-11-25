import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { BrokerSpec, assertSafetyInvariants, requireFoundIf } from '../schemas/broker-spec.js';

describe('BrokerSpec Validation', () => {
  const brokersDir = path.resolve(__dirname, '../../../../brokers');
  const brokerIds = ['spokeo', 'whitepages', 'beenverified'];

  for (const id of brokerIds) {
    it(`validates ${id}/spec.yaml successfully`, () => {
      const specPath = path.join(brokersDir, id, 'spec.yaml');
      expect(fs.existsSync(specPath)).toBe(true);

      const rawYaml = fs.readFileSync(specPath, 'utf-8');
      const parsed = yaml.parse(rawYaml);

      const spec = BrokerSpec.parse(parsed);
      expect(spec.id).toBe(id);
      expect(spec.search_flow.length).toBeGreaterThan(0);
      expect(spec.opt_out_flow.length).toBeGreaterThan(0);

      // Verify that safety invariants are satisfied
      expect(() => assertSafetyInvariants(spec)).not.toThrow();
    });

    it(`${id} declares a found_if classification rule`, () => {
      const specPath = path.join(brokersDir, id, 'spec.yaml');
      const spec = BrokerSpec.parse(yaml.parse(fs.readFileSync(specPath, 'utf-8')));
      const foundIf = requireFoundIf(spec); // throws if missing
      expect(foundIf.selector.length).toBeGreaterThan(0);
      expect(foundIf.description.length).toBeGreaterThan(0);
    });
  }

  it('rejects a spec without found_if when classification is required', () => {
    const spec = BrokerSpec.parse({
      id: 'nofound',
      name: 'No Found',
      url_base: 'https://nofound.example.com',
      opt_out_type: 'web_form',
      search_flow: [{ action: 'wait', selector: 'h1', description: 'wait for page' }],
      opt_out_flow: [
        { action: 'pause_for_human', reason: 'final_submit', instruction: 'Review and click submit yourself.' },
      ],
    });
    expect(() => requireFoundIf(spec)).toThrow(/has no found_if selector/);
  });

  it('rejects found_if with an empty selector', () => {
    expect(() =>
      BrokerSpec.parse({
        id: 'emptyfound',
        name: 'Empty Found',
        url_base: 'https://emptyfound.example.com',
        opt_out_type: 'web_form',
        found_if: { selector: '', description: 'x' },
        search_flow: [{ action: 'wait', selector: 'h1', description: 'wait' }],
        opt_out_flow: [
          { action: 'pause_for_human', reason: 'final_submit', instruction: 'Review and click submit yourself.' },
        ],
      }),
    ).toThrow();
  });

  it('rejects specs missing pause_for_human for captcha_gated brokers', () => {
    const invalidSpec = {
      id: 'badbroker',
      name: 'Bad Broker',
      url_base: 'https://badbroker.example.com',
      opt_out_type: 'captcha_gated',
      search_flow: [
        { action: 'fill', selector: '#search', value: '{{name_first}}', description: 'fill search' },
      ],
      opt_out_flow: [
        { action: 'click', selector: '#submit', description: 'auto submit without pause' },
      ],
    };

    const parsed = BrokerSpec.parse(invalidSpec);
    expect(() => assertSafetyInvariants(parsed)).toThrow(/violates the safety invariant/);
  });
});

/**
 * HARDENING-AUDIT.md P1-1: z.string().url() alone accepted file://, javascript:,
 * data: and plain http:// — the runner then page.goto()'d the spec URL and
 * screenshotted it into evidence. Specs must be https:// only; loopback http://
 * is granted at navigation time by the runner, never in the schema.
 */
describe('BrokerSpec https-only URL scheme (P1-1)', () => {
  const base = {
    id: 'scheme-broker',
    name: 'Scheme Broker',
    url_base: 'https://www.scheme-broker.example',
    opt_out_type: 'web_form',
    search_flow: [{ action: 'wait', selector: 'h1', description: 'wait for page' }],
    opt_out_flow: [
      { action: 'pause_for_human', reason: 'final_submit', instruction: 'Review the form, then submit.' },
    ],
  };

  const hostileUrls = [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://127.0.0.1:8080/admin',
    'http://169.254.169.254/latest/meta-data/',
    'ftp://files.example.com/x',
    'ws://www.scheme-broker.example/socket',
  ];

  it('accepts an https url_base', () => {
    expect(() => BrokerSpec.parse(base)).not.toThrow();
  });

  it.each(hostileUrls)('rejects url_base %s', (url) => {
    expect(() => BrokerSpec.parse({ ...base, url_base: url })).toThrow();
  });

  it.each(hostileUrls)('rejects opt_out_url %s', (url) => {
    expect(() => BrokerSpec.parse({ ...base, opt_out_url: url })).toThrow();
  });

  it('still accepts an https opt_out_url', () => {
    const spec = BrokerSpec.parse({ ...base, opt_out_url: 'https://www.scheme-broker.example/optout' });
    expect(spec.opt_out_url).toBe('https://www.scheme-broker.example/optout');
  });
});
