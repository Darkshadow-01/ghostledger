import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EvidenceItem, EvidenceKind } from '../types/ghostledger';
import { pairBeforeAfter } from './evidence-pair';

function ev(id: string, kind: EvidenceKind, taken_at: number): EvidenceItem {
  return {
    id,
    broker_id: 'broker-1',
    kind,
    origin: 'extension_capture',
    file_name: `${id}.png`,
    mime_type: 'image/png',
    data_url: 'data:image/png;base64,AAAA',
    sha256: `${id}-hash`.padEnd(64, '0'),
    taken_at,
    note: '',
  };
}

describe('pairBeforeAfter', () => {
  it('pairs an after_submit with the latest earlier scan_found and lifts it out of singles', () => {
    const scan = ev('s1', 'scan_found', 100);
    const after = ev('a1', 'after_submit', 200);
    const { pairs, singles } = pairBeforeAfter([scan, after]);

    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].after.id, 'a1');
    assert.equal(pairs[0].before?.id, 's1');
    assert.deepEqual(singles, [], 'the consumed scan renders inside the pair, not twice');
  });

  it('out-of-order input still picks the chronologically latest qualifying scan', () => {
    const scanOld = ev('old', 'scan_found', 100);
    const scanMid = ev('mid', 'scan_found', 300);
    const scanNew = ev('new', 'scan_found', 900);
    const afterEarly = ev('a-early', 'after_submit', 200);
    const afterLate = ev('a-late', 'after_submit', 400);

    // Deliberately shuffled input order
    const { pairs } = pairBeforeAfter([afterLate, scanNew, afterEarly, scanMid, scanOld]);

    const early = pairs.find((p) => p.after.id === 'a-early')!;
    const late = pairs.find((p) => p.after.id === 'a-late')!;
    assert.equal(early.before?.id, 'old', 'latest scan at or before t=200 is t=100');
    assert.equal(late.before?.id, 'mid', 'latest scan at or before t=400 is t=300');
  });

  it('a scan at the exact same timestamp as the submission qualifies (taken_at <=)', () => {
    const scan = ev('same', 'scan_found', 500);
    const after = ev('a', 'after_submit', 500);
    const { pairs, singles } = pairBeforeAfter([scan, after]);
    assert.equal(pairs[0].before?.id, 'same');
    assert.deepEqual(singles, []);
  });

  it('orphan before: a scan newer than every submission stays a standalone card', () => {
    const after = ev('a1', 'after_submit', 100);
    const laterScan = ev('future', 'scan_found', 900);
    const { pairs, singles } = pairBeforeAfter([after, laterScan]);

    assert.equal(pairs[0].before, null, 'nothing at or before the submission exists');
    assert.equal(singles.length, 1);
    assert.equal(singles[0].id, 'future');
    assert.equal(
      singles.some((item) => item.id === 'a1'),
      false,
      'the orphan after is represented by its pair entry, not duplicated'
    );
  });

  it('orphan after: no earlier scan renders as a pair with before = null', () => {
    const after = ev('lonely', 'after_submit', 100);
    const { pairs, singles } = pairBeforeAfter([after]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].before, null);
    assert.deepEqual(singles, []);
  });

  it('non-pairable kinds always render as singles', () => {
    const items = [
      ev('r1', 'recheck', 100),
      ev('n1', 'scan_not_found', 200),
      ev('b1', 'abort_note', 300),
    ];
    const { pairs, singles } = pairBeforeAfter(items);
    assert.deepEqual(pairs, []);
    assert.deepEqual(
      singles.map((s) => s.id),
      ['r1', 'n1', 'b1']
    );
  });

  it('the same scan can serve as before for two submissions with no scan between them', () => {
    const scan = ev('s', 'scan_found', 100);
    const after1 = ev('a1', 'after_submit', 200);
    const after2 = ev('a2', 'after_submit', 300);
    const { pairs } = pairBeforeAfter([scan, after1, after2]);
    assert.equal(pairs.length, 2);
    assert.equal(pairs[0].before?.id, 's');
    assert.equal(pairs[1].before?.id, 's');
  });

  it('ascending input order: picks the LAST qualifying scan, not the first in list order', () => {
    // Deliberately chronological input: a first-qualifying implementation would
    // wrongly return 'old' here.
    const scanOld = ev('old', 'scan_found', 100);
    const scanMid = ev('mid', 'scan_found', 300);
    const after = ev('a', 'after_submit', 400);
    const { pairs, singles } = pairBeforeAfter([scanOld, scanMid, after]);
    assert.equal(pairs[0].before?.id, 'mid', 'latest qualifying scan is t=300, not t=100');
    assert.deepEqual(
      singles.map((s) => s.id),
      ['old'],
      'the superseded scan is unconsumed and stays a standalone card'
    );
  });

  it('is deterministic: identical input yields identical output', () => {
    const items = [
      ev('s2', 'scan_found', 250),
      ev('a1', 'after_submit', 300),
      ev('s1', 'scan_found', 100),
    ];
    assert.deepEqual(pairBeforeAfter(items), pairBeforeAfter(items));
  });
});
