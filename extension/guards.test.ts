/**
 * Extension guard tests — the static half of the Stage 2 gate.
 *
 * Covers the construction-time flow safety gate (flow-core), the hand-rolled
 * bridge guards (guards), the 37-broker slice's URL drift against BROKER_SPECS,
 * and the manifest's permission surface. Runs under `npm test`.
 *
 * Run: npm test   (the test glob includes the extension test files)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { FLOW_MODES, FlowValidationError, OPS, PAUSE_REASONS, validateFlow } from './flow-core.js';
import {
  MAX_DATA_URL_CHARS,
  PROTOCOL_VERSION,
  isAllowedOrigin,
  isPing,
  validateBridgeResponse,
  validateRun,
} from './guards.js';
import { SPEC_KEYS, SPECS } from './specs.js';
import { BROKER_SPECS } from '../src/lib/brokers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('flow-core: the op vocabulary has no solve operation', () => {
  it('OPS is exactly the safe operations (no solve/captcha-solving op exists)', () => {
    assert.deepEqual(
      [...OPS].sort(),
      [
        'capture_screenshot',
        'click',
        'extract_card',
        'extract_match',
        'fill',
        'pause_for_human',
        'settle',
        'wait_for',
      ].sort(),
      'the DSL surface must stay free of any solving/auto-submit capability'
    );
    for (const op of OPS) {
      assert.ok(!/solve|captcha_bypass|auto_submit/i.test(op), `op must not imply solving: ${op}`);
    }
  });

  it('rejects an unknown op even if a future edit invents one (defense in depth)', () => {
    assert.throws(
      () => validateFlow({ mode: 'scan', steps: [{ op: 'solve_captcha', selector: '#x' }] }),
      (err: unknown) => err instanceof FlowValidationError && /unknown_op/.test(err.message),
      'an invented solve op must be rejected at construction time'
    );
  });

  it('every pause reason is one of the three human-gate reasons', () => {
    assert.deepEqual([...PAUSE_REASONS].sort(), ['captcha', 'email_verify', 'review']);
    assert.throws(
      () => validateFlow({ mode: 'scan', steps: [{ op: 'pause_for_human', reason: 'auto', prompt: 'x' }] }),
      FlowValidationError
    );
  });
});

describe('flow-core: construction gate', () => {
  it('accepts every shipped flow in the 37-broker slice (37 brokers x 2 modes)', () => {
    assert.equal(FLOW_MODES.length, 2);
    let checked = 0;
    for (const id of SPEC_KEYS) {
      for (const mode of FLOW_MODES) {
        const flow = { mode, steps: SPECS[id].flows[mode] };
        assert.ok(validateFlow(flow), `${id}/${mode} must be a valid flow`);
        checked += 1;
      }
    }
    assert.equal(checked, SPEC_KEYS.length * FLOW_MODES.length);
  });

  it('rejects a submit-shaped click with no preceding pause_for_human', () => {
    assert.throws(
      () =>
        validateFlow({
          mode: 'opt_out',
          steps: [
            { op: 'wait_for', selector: '#form' },
            { op: 'click', selector: '#of-submit' },
          ],
        }),
      (err: unknown) =>
        err instanceof FlowValidationError && /submit_without_human_pause/.test(err.message),
      'a flow that could submit unreviewed must never validate'
    );
  });

  it('accepts the same submit once a human pause precedes it', () => {
    assert.ok(
      validateFlow({
        mode: 'opt_out',
        steps: [
          { op: 'pause_for_human', reason: 'review', prompt: 'check the form' },
          { op: 'click', selector: '#of-submit' },
        ],
      })
    );
  });

  it('accepts a bounded extract_card and rejects an unbounded one', () => {
    assert.ok(
      validateFlow({
        mode: 'scan',
        steps: [{ op: 'extract_card', selector: '.result-card', limit: 10 }],
      })
    );
    for (const limit of [0, 21, 1.5, -1]) {
      assert.throws(
        () => validateFlow({ mode: 'scan', steps: [{ op: 'extract_card', selector: '.c', limit }] }),
        (err: unknown) =>
          err instanceof FlowValidationError && /bad_extract_limit/.test(err.message),
        `limit ${limit} must be rejected`
      );
    }
    assert.throws(
      () => validateFlow({ mode: 'scan', steps: [{ op: 'extract_card' }] }),
      FlowValidationError,
      'a selector is required'
    );
  });

  it('accepts a bounded settle and rejects an unbounded one', () => {
    for (const ms of [0, 500, 2000, 5000, undefined]) {
      assert.ok(
        validateFlow({ mode: 'scan', steps: [{ op: 'settle', ms }] }),
        `ms ${ms} must be accepted`
      );
    }
    for (const ms of [-1, 5001, 1.5, '2000']) {
      assert.throws(
        () => validateFlow({ mode: 'scan', steps: [{ op: 'settle', ms }] }),
        (err: unknown) =>
          err instanceof FlowValidationError && /bad_settle_ms/.test(err.message),
        `ms ${ms} must be rejected`
      );
    }
  });

  it('rejects malformed steps', () => {
    assert.throws(() => validateFlow({ mode: 'scan', steps: [] }), FlowValidationError);
    assert.throws(() => validateFlow(null), FlowValidationError);
    assert.throws(
      () => validateFlow({ mode: 'nope', steps: [{ op: 'wait_for', selector: '#x' }] }),
      FlowValidationError
    );
    assert.throws(
      () => validateFlow({ mode: 'scan', steps: [{ op: 'fill', selector: '#x', field: 'ssn' }] }),
      FlowValidationError
    );
  });
});

describe('guards: origin pin', () => {
  it('accepts only local http origins', () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:8080', 'http://localhost']) {
      assert.equal(isAllowedOrigin(origin), true, `${origin} should be allowed`);
    }
  });

  it('rejects everything else', () => {
    const denied = [
      'https://localhost',
      'http://evil.localhost',
      'http://localhost.evil.com',
      'https://www.spokeo.com',
      'null',
      '',
      'not-a-origin',
      42,
      null,
      undefined,
    ];
    for (const origin of denied) {
      assert.equal(isAllowedOrigin(origin as string), false, `${String(origin)} must be denied`);
    }
  });
});

describe('guards: run request', () => {
  const good = {
    v: PROTOCOL_VERSION,
    type: 'run',
    brokerId: 'spokeo',
    mode: 'opt_out',
    fields: { first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com' },
  };

  it('accepts a well-formed request and normalizes fields', () => {
    const out = validateRun(good, SPEC_KEYS);
    assert.ok(out);
    assert.equal(out.brokerId, 'spokeo');
    assert.equal(out.mode, 'opt_out');
    assert.equal(out.fields.first_name, 'Jane');
  });

  it('rejects structural violations', () => {
    const cases: Array<[string, unknown]> = [
      ['null', null],
      ['array', []],
      ['wrong version', { ...good, v: 99 }],
      ['wrong type', { ...good, type: 'ping' }],
      ['unknown broker', { ...good, brokerId: 'not-a-broker' }],
      ['bad mode', { ...good, mode: 'solve' }],
      ['extra key', { ...good, extra: 1 }],
      [
        'unknown field',
        { ...good, fields: { ...good.fields, ssn: '123' } },
      ],
      ['oversized field', { ...good, fields: { first_name: 'x'.repeat(500) } }],
      ['non-https profile url', { ...good, fields: { profile_url: 'http://x.test/p' } }],
      ['javascript url', { ...good, fields: { profile_url: 'javascript:alert(1)' } }],
      ['too many aliases', { ...good, fields: { aliases: Array(21).fill('a') } }],
    ];
    for (const [label, msg] of cases) {
      assert.equal(validateRun(msg as object, SPEC_KEYS), null, `${label} must be rejected`);
    }
  });

  it('carries the disambiguation fields the vault can now unlock', () => {
    const out = validateRun(
      {
        ...good,
        fields: {
          phone: '+1 206 555 0142',
          street_address: '123 Analytical Engine Way',
          zip_code: '98101',
          birth_year: '1815',
          alt_emails: ['ada.alt@example.test'],
          alt_phones: ['+1 206 555 0199'],
        },
      },
      SPEC_KEYS
    );
    assert.ok(out, 'a request with only the new fields must be valid');
    assert.equal(out.fields.phone, '+1 206 555 0142');
    assert.equal(out.fields.street_address, '123 Analytical Engine Way');
    assert.equal(out.fields.zip_code, '98101');
    assert.equal(out.fields.birth_year, '1815');
    assert.deepEqual(out.fields.alt_emails, ['ada.alt@example.test']);
    assert.deepEqual(out.fields.alt_phones, ['+1 206 555 0199']);
  });

  it('bounds the disambiguation fields like every other PII field', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['oversized phone', { phone: '9'.repeat(201) }],
      ['non-string zip', { zip_code: 98101 }],
      ['too many alt emails', { alt_emails: Array(6).fill('a@b.test') }],
      ['non-string alt phone', { alt_phones: [42] }],
      ['oversized alt email', { alt_emails: ['a'.repeat(201)] }],
      ['alt emails not an array', { alt_emails: 'a@b.test' }],
    ];
    for (const [label, fields] of cases) {
      assert.equal(
        validateRun({ ...good, fields: { ...good.fields, ...fields } }, SPEC_KEYS),
        null,
        `${label} must be rejected`
      );
    }
  });
});

describe('guards: bridge response (SPA side)', () => {
  const okResult = {
    v: PROTOCOL_VERSION,
    type: 'result',
    ok: true,
    found: true,
    profileUrl: 'https://www.spokeo.com/p/1',
    evidence: [{ label: 'before', dataUrl: `data:image/png;base64,${'A'.repeat(64)}` }],
    pausedFor: ['captcha'],
    captureBlocked: false,
  };

  it('carries bounded candidate cards for the local matcher', () => {
    const withCards = {
      ...okResult,
      cards: [
        { text: 'Ada Lovelace, 41, Seattle, WA', profileUrl: 'https://www.spokeo.com/p/1' },
        { text: 'Ada Lovelace, Portland, OR', profileUrl: '' },
      ],
    };
    const out = validateBridgeResponse(withCards);
    assert.ok(out);
    assert.equal(out.cards?.length, 2);
    assert.equal(out.cards?.[0].text, 'Ada Lovelace, 41, Seattle, WA');
  });

  it('rejects unbounded or malformed cards', () => {
    const bad = [
      { cards: Array(21).fill({ text: 'x', profileUrl: '' }) },
      { cards: [{ text: 'x'.repeat(2001), profileUrl: '' }] },
      { cards: [{ text: 'x', profileUrl: 'http://x.test/p' }] },
      { cards: [{ text: 42, profileUrl: '' }] },
      { cards: 'nope' },
    ];
    for (const patch of bad) {
      assert.equal(validateBridgeResponse({ ...okResult, ...patch }), null);
    }
  });

  it('accepts a well-formed result and pong', () => {
    assert.ok(validateBridgeResponse(okResult));
    const pong = validateBridgeResponse({
      v: PROTOCOL_VERSION,
      type: 'pong',
      version: '0.1.0',
      brokers: ['spokeo'],
    });
    assert.deepEqual(pong, { type: 'pong', version: '0.1.0', brokers: ['spokeo'] });
    const err = validateBridgeResponse({
      v: PROTOCOL_VERSION,
      type: 'result',
      ok: false,
      error: 'tab_closed_by_user',
    });
    assert.equal(err?.ok, false);
  });

  it('rejects malformed results', () => {
    const cases: Array<[string, unknown]> = [
      ['null', null],
      ['wrong version', { ...okResult, v: 2 }],
      ['missing found', { ...okResult, found: undefined }],
      ['bad profile url', { ...okResult, profileUrl: 'javascript:alert(1)' }],
      ['unknown evidence label', { ...okResult, evidence: [{ label: 'mid', dataUrl: 'data:image/png;base64,AA' }] }],
      ['non-image data url', { ...okResult, evidence: [{ label: 'before', dataUrl: 'data:text/html;base64,AA' }] }],
      ['oversized data url', { ...okResult, evidence: [{ label: 'before', dataUrl: `data:image/png;base64,${'A'.repeat(MAX_DATA_URL_CHARS)}` }] }],
      ['too much evidence', { ...okResult, evidence: Array(5).fill(okResult.evidence[0]) }],
      ['extra key', { ...okResult, sneaky: 1 }],
      ['bad pausedFor', { ...okResult, pausedFor: 'captcha' }],
      ['bad captureBlocked', { ...okResult, captureBlocked: 'yes' }],
      ['missing captureBlocked', { ...okResult, captureBlocked: undefined }],
      ['pong without brokers', { v: PROTOCOL_VERSION, type: 'pong', version: '0.1.0' }],
      ['pong brokers not an array', { v: PROTOCOL_VERSION, type: 'pong', version: '0.1.0', brokers: 'spokeo' }],
      ['pong brokers unbounded', { v: PROTOCOL_VERSION, type: 'pong', version: '0.1.0', brokers: Array(65).fill('x') }],
    ];
    for (const [label, msg] of cases) {
      assert.equal(validateBridgeResponse(msg as object), null, `${label} must be rejected`);
    }
  });

  it('ping guard is exact', () => {
    assert.equal(isPing({ v: PROTOCOL_VERSION, type: 'ping' }), true);
    assert.equal(isPing({ v: PROTOCOL_VERSION, type: 'ping', extra: 1 }), false);
    assert.equal(isPing({ type: 'ping' }), false);
  });
});

describe('specs: URLs and gates never drift from BROKER_SPECS', () => {
  // Option (A) (Stage 2.8): compare against the real catalog object instead of
  // raw-text string windows — factory rows derive their id from `domain:`, so
  // an `id: '<id>'` text search cannot resolve them at all.
  function catalogSpec(id: string): {
    search: string;
    optout: string;
    captcha: boolean;
    email: boolean;
    fields: string[];
  } {
    const spec = BROKER_SPECS.find((s) => s.id === id);
    assert.ok(spec, `${id} must exist in BROKER_SPECS`);
    return {
      search: spec.search_url,
      optout: spec.opt_out_url,
      captcha: spec.requires_captcha,
      email: spec.requires_email_verification,
      fields: [...spec.required_fields],
    };
  }

  it('each slice broker mirrors its catalog search_url and opt_out_url', () => {
    for (const id of SPEC_KEYS) {
      const spec = catalogSpec(id);
      assert.equal(SPECS[id].searchUrl, spec.search, `${id} searchUrl drifted from the catalog`);
      assert.equal(SPECS[id].optOutUrl, spec.optout, `${id} optOutUrl drifted from the catalog`);
    }
  });

  it('human gates in the flow match the catalog flags', () => {
    for (const id of SPEC_KEYS) {
      const spec = catalogSpec(id);
      const reasons = SPECS[id].flows.opt_out
        .filter((s) => s.op === 'pause_for_human')
        .map((s) => (s as { reason: string }).reason);
      if (spec.captcha) {
        assert.ok(reasons.includes('captcha'), `${id} requires a captcha pause`);
      } else {
        assert.ok(!reasons.includes('captcha'), `${id} must not pause for a captcha it does not have`);
      }
      if (spec.email) {
        assert.ok(reasons.includes('email_verify'), `${id} requires an email-verification pause`);
      } else {
        assert.ok(!reasons.includes('email_verify'), `${id} must not pause for email it does not require`);
      }
    }
  });

  it('every catalog required field is filled by the opt-out flow', () => {
    for (const id of SPEC_KEYS) {
      const spec = catalogSpec(id);
      assert.deepEqual(SPECS[id].requiredFields, spec.fields, `${id} requiredFields drifted`);
      const filled = SPECS[id].flows.opt_out
        .filter((s) => s.op === 'fill')
        .map((s) => (s as { field: string }).field);
      for (const field of spec.fields) {
        assert.ok(filled.includes(field), `${id} flow must fill required field ${field}`);
      }
    }
  });

  it('the slice is exactly 37 brokers', () => {
    assert.equal(SPEC_KEYS.length, 37);
    assert.deepEqual(
      [...SPEC_KEYS].sort(),
      [
        'addresses-com',
        'addresssearch-com',
        'anywho-com',
        'beenverified',
        'bumper-com',
        'callersmart-com',
        'checkpeople-com',
        'criminalrecords-com',
        'facebook-off-facebook',
        'familytreenow-com',
        'fastpeoplesearch',
        'freepeopledirectory-com',
        'gladiknow-com',
        'goodsearch-com',
        'google-results-about-you',
        'instagram',
        'instantcheckmate-com',
        'intelius',
        'kidslivesafe-com',
        'microsoft-bing',
        'mylife',
        'peoplefinders',
        'peoplelooker',
        'pipl-com',
        'recordsfinder-com',
        'recordspage-org',
        'searchbug-com',
        'searchpublicrecords-com',
        'searchquarry-com',
        'spokeo',
        'spydialer-com',
        'staterecords-org',
        'truepeoplesearch',
        'truthfinder-com',
        'ussearch',
        'whitepages',
        'yahoo-search',
      ]
    );
  });
});

describe('manifest: the whole permission surface', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8')
  ) as Record<string, unknown>;

  it('requests only activeTab + scripting + storage (session-scoped run state)', () => {
    assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  });

  it('the only storage it touches is chrome.storage.session, never local or sync', () => {
    // A multi-page run needs to survive a navigation, so progress is persisted —
    // in memory only. Nothing may reach disk: that is the zero-state promise.
    const sources = ['background.js', 'content.js', 'run-state.js'].map((f) => ({
      f,
      text: fs.readFileSync(path.join(root, 'extension', f), 'utf8'),
    }));
    for (const { f, text } of sources) {
      assert.ok(!/chrome\.storage\.(local|sync)/.test(text), `${f} must not use local/sync storage`);
      for (const match of text.matchAll(/chrome\.storage\.([a-zA-Z]+)/g)) {
        assert.equal(match[1], 'session', `${f} may only use chrome.storage.session`);
      }
    }
  });

  it('host permissions are exactly the 45 slice hosts, no <all_urls>', () => {
    const hosts = manifest.host_permissions as string[];
    // Exact set, not a prefix regex: a broadened or extra host must fail here.
    const expected = [
      'https://accountscenter.facebook.com/*',
      'https://addresses.com/*',
      'https://addresssearch.com/*',
      'https://anywho.com/*',
      'https://bumper.com/*',
      'https://callersmart.com/*',
      'https://checkpeople.com/*',
      'https://criminalrecords.com/*',
      'https://familytreenow.com/*',
      'https://freepeopledirectory.com/*',
      'https://gladiknow.com/*',
      'https://goodsearch.com/*',
      'https://instantcheckmate.com/*',
      'https://kidslivesafe.com/*',
      'https://m.privacy.yahoo.com/*',
      'https://myactivity.google.com/*',
      'https://pipl.com/*',
      'https://recordsfinder.com/*',
      'https://recordspage.org/*',
      'https://search.yahoo.com/*',
      'https://searchbug.com/*',
      'https://searchpublicrecords.com/*',
      'https://searchquarry.com/*',
      'https://spydialer.com/*',
      'https://staterecords.org/*',
      'https://truthfinder.com/*',
      'https://www.addresssearch.com/*',
      'https://www.beenverified.com/*',
      'https://www.bing.com/*',
      'https://www.facebook.com/*',
      'https://www.fastpeoplesearch.com/*',
      'https://www.goodsearch.com/*',
      'https://www.google.com/*',
      'https://www.instagram.com/*',
      'https://www.intelius.com/*',
      'https://www.mylife.com/*',
      'https://www.peoplefinders.com/*',
      'https://www.peoplelooker.com/*',
      'https://www.searchbug.com/*',
      'https://www.searchquarry.com/*',
      'https://www.spokeo.com/*',
      'https://www.spydialer.com/*',
      'https://www.truepeoplesearch.com/*',
      'https://www.ussearch.com/*',
      'https://www.whitepages.com/*',
    ];
    assert.equal(hosts.length, 45);
    // sorted on both sides: this is a set assertion, not an ordering one
    assert.deepEqual([...hosts].sort(), [...expected].sort());
    assert.ok(!hosts.some((h) => h.includes('<all_urls>') || h === '<all_urls>'));
    assert.ok(hosts.every((h) => h.startsWith('https://')), 'every host must be https-scoped');
    assert.ok(!JSON.stringify(manifest).includes('webRequest'));
    assert.ok(!JSON.stringify(manifest).includes('"tabs"'));
  });

  it('externally_connectable is pinned to local origins only', () => {
    const matches = (manifest.externally_connectable as { matches: string[] }).matches;
    assert.deepEqual(matches, ['http://localhost/*', 'http://127.0.0.1/*']);
  });

  it('pins a stable key so the SPA can hardcode one extension id', () => {
    assert.equal(typeof manifest.key, 'string');
    assert.ok((manifest.key as string).length > 100);
  });

  it('declares a module service worker and no static content scripts', () => {
    assert.deepEqual(manifest.background, { service_worker: 'background.js', type: 'module' });
    assert.ok(!('content_scripts' in manifest), 'injection must be on-demand only');
  });
});

describe('custom brokers never widen the extension surface (Stage 2.5 Wave B)', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8')
  ) as Record<string, unknown>;

  it('no spec key is a custom-broker id', () => {
    for (const id of SPEC_KEYS) {
      assert.equal(id.startsWith('custom-'), false, `${id} must not be a custom id`);
    }
  });

  it('the bridge rejects a custom-broker run request outright', () => {
    assert.equal(
      validateRun(
        { v: PROTOCOL_VERSION, type: 'run', brokerId: 'custom-acme-removal', mode: 'scan', fields: {} },
        SPEC_KEYS
      ),
      null,
      'custom ids are vault-local and must never reach the extension'
    );
  });

  it('the manifest grants no host for a custom broker', () => {
    const hosts = manifest.host_permissions as string[];
    assert.equal(hosts.length, 45);
    assert.equal(hosts.some((h) => h.includes('custom')), false);
    assert.equal(JSON.stringify(manifest).includes('<all_urls>'), false);
  });
});
