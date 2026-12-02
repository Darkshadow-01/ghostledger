/**
 * Multi-page continuity: a broker flow outlives the document that started it.
 *
 * The store is the only thing that survives a navigation or an MV3 worker
 * restart, so these tests treat a fresh store over the same storage as a
 * restarted worker and assert what it can and cannot resume.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RUN_KEY, createRunStore, resumePlan } from './run-state.js';

/** chrome.storage.session stand-in: values are cloned like the real API. */
function memoryStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v));
    },
    dump: () => Object.fromEntries(map),
  };
}

const RUN = {
  runId: 'run-1',
  tabId: 42,
  brokerId: 'spokeo',
  mode: 'opt_out',
  flow: { mode: 'opt_out', steps: [{ op: 'wait_for', selector: '#a' }, { op: 'click', selector: '#of-submit', navigates: true }] },
  fields: { first_name: 'Ada' },
};

describe('createRunStore', () => {
  it('persists the run under RUN_KEY and never the evidence bytes', async () => {
    const storage = memoryStorage();
    const store = createRunStore(storage);
    const state = await store.begin(RUN);

    assert.equal(state.status, 'running');
    assert.equal(state.stepIndex, 0);
    const persisted = storage.dump()[RUN_KEY];
    assert.equal(persisted.runId, 'run-1');
    assert.equal(persisted.tabId, 42);
    assert.equal(persisted.brokerId, 'spokeo');
    assert.equal('evidence' in persisted, false, 'evidence must never reach storage');
  });

  it('a restarted worker sees the run it was waiting on', async () => {
    const storage = memoryStorage();
    await createRunStore(storage).begin(RUN);
    await createRunStore(storage).progress('run-1', { stepIndex: 1 });

    const revived = await createRunStore(storage).load();
    assert.equal(revived.runId, 'run-1');
    assert.equal(revived.stepIndex, 1);
    assert.deepEqual(revived.evidence, [], 'evidence is memory-only by construction');
  });

  it('records a pause and clears it when the step completes', async () => {
    const store = createRunStore(memoryStorage());
    await store.begin(RUN);
    await store.progress('run-1', { pausedAt: 1 });
    assert.equal((await store.load()).pausedAt, 1);

    await store.progress('run-1', { stepIndex: 2, pausedAt: null });
    const state = await store.load();
    assert.equal(state.pausedAt, null);
    assert.equal(state.stepIndex, 2);
  });

  it('ignores progress for a run it is not tracking', async () => {
    const store = createRunStore(memoryStorage());
    await store.begin(RUN);
    const after = await store.progress('other-run', { stepIndex: 9 });
    assert.equal(after.stepIndex, 0);
  });

  it('ignores progress after the run finished', async () => {
    const store = createRunStore(memoryStorage());
    await store.begin(RUN);
    await store.finish('run-1', true);
    const after = await store.progress('run-1', { stepIndex: 5 });
    assert.equal(after.stepIndex, 0);
    assert.equal(after.status, 'done');
  });
});

describe('resumePlan', () => {
  async function runningState(patch = {}) {
    const store = createRunStore(memoryStorage());
    await store.begin(RUN);
    if (patch) await store.progress('run-1', patch);
    return store.load();
  }

  it('resumes the run tab at the next step after a completed one', async () => {
    const plan = resumePlan(await runningState({ stepIndex: 1 }), 42);
    assert.equal(plan.runId, 'run-1');
    assert.equal(plan.fromStep, 1);
    assert.equal(plan.flow.mode, 'opt_out');
    assert.deepEqual(plan.fields, { first_name: 'Ada' });
  });

  it('treats a navigation during a human pause as that step completed', async () => {
    const plan = resumePlan(await runningState({ stepIndex: 1, pausedAt: 1 }), 42);
    assert.equal(plan.fromStep, 2, 'must not re-open the pause the human just satisfied');
  });

  it('carries the accumulated result across the document boundary', async () => {
    const plan = resumePlan(
      await runningState({
        stepIndex: 1,
        found: true,
        profileUrl: 'https://www.spokeo.com/Ada-Lovelace',
        pausedFor: ['captcha'],
        captureBlocked: true,
      }),
      42
    );
    assert.deepEqual(plan.progress, {
      found: true,
      profileUrl: 'https://www.spokeo.com/Ada-Lovelace',
      pausedFor: ['captcha'],
      captureBlocked: true,
    });
  });

  it('never resumes another tab, a finished run, or the initial load', async () => {
    assert.equal(resumePlan(await runningState({ stepIndex: 1 }), 7), null, 'other tab');
    assert.equal(resumePlan(await runningState({ stepIndex: 0 }), 42), null, 'initial load');
    assert.equal(resumePlan(null, 42), null, 'no run');
  });

  it('does not resume a run that already errored', async () => {
    const storage = memoryStorage();
    const store = createRunStore(storage);
    await store.begin(RUN);
    await store.progress('run-1', { stepIndex: 1 });
    await store.finish('run-1', false);
    assert.equal(resumePlan(await store.load(), 42), null);
  });
});
