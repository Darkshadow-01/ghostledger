// MV3 service worker: the only bridge between the local SPA (external messages)
// and the broker tab (content script). Validates every inbound message with the
// shared hand-rolled guards, runs flows, relays viewport captures.
//
// State policy: run PROGRESS lives in chrome.storage.session (memory-only,
// cleared when the browser closes) so a flow survives a navigation and a worker
// restart. Evidence bytes stay in memory. Nothing is ever written to disk —
// the guards suite pins that.

import { PROTOCOL_VERSION, isAllowedOrigin, isPing, validateRun } from './guards.js';
import { SPECS, SPEC_KEYS } from './specs.js';
import { buildSearchUrl } from './search-url.js';
import { validateFlow } from './flow-core.js';
import { createRunStore, resumePlan } from './run-state.js';

const VERSION = '0.1.0';
/** runId -> { resolve, reject, tabId } for in-flight assisted runs. */
const pending = new Map();
const store = createRunStore(chrome.storage.session);
let keepalive = null;
/** Guards against two resumes for one navigation. */
let resuming = false;

function errorResult(error) {
  return {
    v: PROTOCOL_VERSION,
    type: 'result',
    ok: false,
    error: String(error ?? 'unknown_error').slice(0, 500),
  };
}

// --- SPA -> extension (externally_connectable) --------------------------------
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!isAllowedOrigin(sender.origin ?? '')) {
    sendResponse(errorResult('origin_not_allowed'));
    return;
  }
  if (isPing(msg)) {
    // brokers: which specs this build supports, computed from SPECS — the SPA
    // never hardcodes a broker list (and shows the assisted button only here).
    sendResponse({ v: PROTOCOL_VERSION, type: 'pong', version: VERSION, brokers: SPEC_KEYS });
    return;
  }
  const run = validateRun(msg, SPEC_KEYS);
  if (!run) {
    sendResponse(errorResult('invalid_message'));
    return;
  }
  startRun(run)
    .then(sendResponse)
    .catch((err) => sendResponse(errorResult(err?.message ?? err)));
  // Keep the message channel (and this worker) alive for the whole run.
  return true;
});

// --- content script -> worker (captures, completion) --------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.source !== 'ghostledger-content' || !sender.tab) return false;

  if (msg.type === 'capture') {
    (async () => {
      try {
        // captureVisibleTab grabs whatever is active in the window — make our
        // broker tab active first so a stray focus can't poison the evidence.
        await chrome.tabs.update(sender.tab.id, { active: true });
        let dataUrl;
        // Chrome rate-limits captureVisibleTab and counts every attempt,
        // including denied ones. Pace retries across the quota window instead
        // of failing the run — the quota governs spam, not access; the access
        // check still runs on every attempt.
        for (let attempt = 0; ; attempt++) {
          try {
            dataUrl = await chrome.tabs.captureVisibleTab(sender.tab.windowId);
            break;
          } catch (err) {
            if (!/quota/i.test(String(err?.message ?? err)) || attempt >= 2) throw err;
            await new Promise((r) => setTimeout(r, 1200));
          }
        }
        sendResponse({ ok: true, dataUrl });
      } catch (err) {
        const error = String(err?.message ?? err);
        // Chrome only allows capture with <all_urls> or a per-tab activeTab
        // grant, and the grant comes only from a real toolbar/context-menu/
        // shortcut click. Signal the content script to ask the human for it
        // instead of failing the run — <all_urls> is deliberately absent.
        const needsInvocation = /activeTab|all_urls/i.test(error);
        sendResponse(
          needsInvocation ? { ok: false, reason: 'needs_invocation', error } : { ok: false, error }
        );
      }
    })();
    return true; // async response
  }

  // Progress from the page: what the worker must remember if this document
  // disappears (navigation) or the worker itself is restarted.
  if (msg.type === 'step' || msg.type === 'paused') {
    void (async () => {
      const state = await store.load();
      // Only the tab that owns the run may move it forward.
      if (!state || state.tabId !== sender.tab.id) return;
      await store.progress(msg.runId, {
        ...(msg.type === 'step' ? { stepIndex: msg.stepIndex, pausedAt: null } : {}),
        ...(msg.type === 'paused' ? { pausedAt: msg.stepIndex } : {}),
        ...(msg.progress && typeof msg.progress === 'object' ? msg.progress : {}),
      });
    })();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'flow-done' || msg.type === 'flow-error') {
    const entry = pending.get(msg.runId);
    if (entry) {
      pending.delete(msg.runId);
      if (msg.type === 'flow-done') entry.resolve(msg.result);
      else entry.reject(new Error(msg.error));
    }
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

// --- multi-page continuity ----------------------------------------------------
// The flow can land on a new document (submit -> confirmation, email link). The
// content script is gone with the old page; re-inject it at the step the worker
// remembers. Only the run's own tab may trigger this.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'complete') return;
  void (async () => {
    if (resuming) return;
    const plan = resumePlan(await store.load(), tabId);
    if (!plan) return;
    resuming = true;
    try {
      await sendFlow(tabId, plan);
    } catch {
      // The document may still be settling; the next navigation retries, and a
      // run that truly cannot resume fails through the SPA's port instead.
    } finally {
      resuming = false;
    }
  })();
});

// If the human closes the broker tab mid-run, fail loudly instead of hanging.
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [runId, entry] of pending) {
    if (entry.tabId === tabId) {
      pending.delete(runId);
      entry.reject(new Error('tab_closed_by_user'));
    }
  }
});

/** Live-spike brokers whose opt-out form needs the framework-safe connector. */
const CONNECTOR_HOSTS = [
  'www.whitepages.com',
  'www.spokeo.com',
  'www.fastpeoplesearch.com',
  'www.truepeoplesearch.com',
  'www.intelius.com',
];

/** Connector files for the page in `tabId`, or [] when it has none. */
async function connectorFilesFor(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const host = new URL(tab.url ?? '').hostname;
    return CONNECTOR_HOSTS.includes(host)
      ? ['connectors/framework.js', `connectors/${host}.js`]
      : [];
  } catch {
    return [];
  }
}

/** Inject the flow into a tab at `fromStep`, returning once the page accepted it. */
async function sendFlow(tabId, plan) {
  const connector = await connectorFilesFor(tabId);
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [...connector, 'content.js'],
  });
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(
      tabId,
      {
        source: 'ghostledger-bg',
        type: plan.fromStep > 0 ? 'resume' : 'run',
        runId: plan.runId,
        flow: plan.flow,
        fields: plan.fields,
        fromStep: plan.fromStep,
        progress: plan.progress,
      },
      (ack) => {
        if (chrome.runtime.lastError) {
          reject(new Error(`content_unreachable: ${chrome.runtime.lastError.message}`));
        } else if (!ack || ack.accepted !== true) {
          reject(new Error('content_rejected_run'));
        } else {
          resolve(undefined);
        }
      }
    );
  });
}

async function startRun(run) {
  const spec = SPECS[run.brokerId];
  const flow = { mode: run.mode, steps: spec.flows[run.mode] };
  // Construction gate: throws on any unsafe/malformed flow (e.g. a submit
  // click with no preceding pause_for_human).
  validateFlow(flow);

  // Scan mode opens the prefilled search when the broker has a confirmed
  // template; the catalog's generic search_url is only a fallback. Opt-out
  // mode always opens the broker's own removal page.
  const searchUrl = run.mode === 'scan' ? buildSearchUrl(run.brokerId, run.fields) : null;
  const url = run.mode === 'scan' ? (searchUrl ?? spec.searchUrl) : spec.optOutUrl;
  const tab = await chrome.tabs.create({ url, active: true });
  const runId = crypto.randomUUID();
  const state = await store.begin({
    runId,
    tabId: tab.id,
    brokerId: run.brokerId,
    mode: run.mode,
    flow,
    fields: run.fields,
  });
  startKeepalive();
  let ok = false;
  try {
    await waitForTabComplete(tab.id, 30_000);

    const result = await new Promise((resolve, reject) => {
      pending.set(runId, { resolve, reject, tabId: tab.id });
      sendFlow(tab.id, {
        runId,
        flow,
        fields: run.fields,
        fromStep: 0,
        progress: {
          found: state.found,
          profileUrl: state.profileUrl,
          pausedFor: state.pausedFor,
          captureBlocked: state.captureBlocked,
        },
      }).catch((err) => {
        pending.delete(runId);
        reject(err);
      });
    });

    ok = true;
    return { v: PROTOCOL_VERSION, type: 'result', ok: true, ...result };
  } finally {
    stopKeepalive();
    pending.delete(runId);
    void store.finish(runId, ok);
    chrome.tabs.remove(tab.id).catch(() => {
      /* already closed */
    });
  }
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      fn(value);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish(resolve, undefined);
    };
    const timer = setTimeout(() => finish(reject, new Error('tab_load_timeout')), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then((t) => {
        if (t.status === 'complete') finish(resolve, undefined);
        else if (Date.now() > deadline) finish(reject, new Error('tab_load_timeout'));
      })
      .catch((err) => finish(reject, err));
  });
}

// MV3 workers suspend when idle; a run waits on human input for minutes, so
// poke the runtime to reset the idle timer until the run settles.
function startKeepalive() {
  if (keepalive !== null) return;
  keepalive = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => {});
  }, 20_000);
}

function stopKeepalive() {
  if (keepalive === null) return;
  clearInterval(keepalive);
  keepalive = null;
}
