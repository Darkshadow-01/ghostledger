import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evidenceSource } from './evidence-source';

describe('evidenceSource: only an automated probe is probe_verified', () => {
  it('promotes extension scans and rechecks', () => {
    for (const kind of ['scan_found', 'scan_not_found', 'recheck'] as const) {
      assert.equal(evidenceSource({ origin: 'extension_capture', kind }), 'probe_verified');
    }
  });

  it('never promotes a human confirmation, even when the extension captured it', () => {
    for (const kind of ['after_submit', 'broker_reply', 'abort_note'] as const) {
      assert.equal(evidenceSource({ origin: 'extension_capture', kind }), 'user_attested');
    }
  });

  it('never promotes a picked file or a locally rendered receipt', () => {
    for (const origin of ['uploaded_screenshot', 'self_attested_receipt'] as const) {
      for (const kind of ['scan_found', 'scan_not_found', 'recheck', 'after_submit'] as const) {
        assert.equal(evidenceSource({ origin, kind }), 'user_attested');
      }
    }
  });
});
