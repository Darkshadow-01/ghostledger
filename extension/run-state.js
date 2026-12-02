// Multi-page run continuity for the MV3 worker.
//
// A broker flow outlives the page that started it: the submit navigates to a
// confirmation page, the email gate lands on a new document, and Chrome may
// kill the worker while it waits on a human. Progress therefore lives in
// chrome.storage.session — memory only, cleared when the browser closes, never
// written to disk. Evidence bytes are deliberately NOT persisted here.

export const RUN_KEY = 'gl_active_run';

/**
 * Run store over chrome.storage.session (or a Map-backed stub in tests).
 * The persisted copy drops `evidence` so a multi-megabyte screenshot can never
 * push the session quota; a worker restart loses pre-restart screenshots and
 * the SPA's upload fallback covers them.
 */
export function createRunStore(storage) {
  let state = null;
  let loaded = false;

  async function load() {
    if (!loaded) {
      loaded = true;
      const stored = (await storage.get(RUN_KEY))[RUN_KEY];
      if (stored) state = { ...stored, evidence: [] };
    }
    return state;
  }

  function persist() {
    if (!state) return Promise.resolve();
    const { evidence, ...rest } = state;
    return storage.set({ [RUN_KEY]: rest });
  }

  return {
    load,
    async begin(run) {
      await load();
      state = {
        ...run,
        stepIndex: 0,
        pausedAt: null,
        found: false,
        profileUrl: '',
        pausedFor: [],
        captureBlocked: false,
        evidence: [],
        status: 'running',
      };
      await persist();
      return state;
    },
    /** Step/pause reports. `pausedAt: null` clears a pause; undefined leaves it. */
    async progress(runId, patch) {
      const s = await load();
      if (!s || s.runId !== runId || s.status !== 'running') return s;
      if (patch.stepIndex !== undefined) s.stepIndex = patch.stepIndex;
      if (patch.pausedAt !== undefined) s.pausedAt = patch.pausedAt;
      if (patch.found !== undefined) s.found = patch.found === true;
      if (typeof patch.profileUrl === 'string') s.profileUrl = patch.profileUrl;
      if (Array.isArray(patch.pausedFor)) {
        s.pausedFor = patch.pausedFor.slice(0, 32).map((r) => String(r).slice(0, 40));
      }
      if (patch.captureBlocked !== undefined) s.captureBlocked = patch.captureBlocked === true;
      await persist();
      return s;
    },
    async finish(runId, ok) {
      const s = await load();
      if (!s || s.runId !== runId) return s;
      s.status = ok ? 'done' : 'error';
      s.evidence = [];
      await persist();
      return s;
    },
  };
}

/**
 * What a completed navigation of `tabId` should do, or null for "not ours".
 * A navigation that lands while a human pause is open IS the human finishing
 * that step (they followed the email link), so the pause is consumed and the
 * flow resumes after it.
 */
export function resumePlan(state, tabId) {
  if (!state || state.status !== 'running' || state.tabId !== tabId) return null;
  const fromStep = state.pausedAt !== null ? state.pausedAt + 1 : state.stepIndex;
  // shortcut: step 0 is never resumed — its navigation races startRun's own
  // injection; upgrade if a broker's landing URL redirects before step 0.
  if (fromStep === 0) return null;
  return {
    runId: state.runId,
    fromStep,
    flow: state.flow,
    fields: state.fields,
    progress: {
      found: state.found,
      profileUrl: state.profileUrl,
      pausedFor: state.pausedFor,
      captureBlocked: state.captureBlocked,
    },
  };
}
