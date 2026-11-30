// MV3 service worker: the only bridge between the local SPA (external messages)
// and the broker tab (content script). Validates every inbound message with the
// shared hand-rolled guards, runs flows, relays viewport captures, and keeps
// zero state — the storage permission is not requested, so nothing a run
// touches can outlive it.

import { PROTOCOL_VERSION, isAllowedOrigin, isPing, validateRun } from './guards.js';
import { SPECS, SPEC_KEYS } from './specs.js';
import { validateFlow } from './flow-core.js';

const VERSION = '0.1.0';
/** runId -> { resolve, reject, tabId } for in-flight assisted runs. */
const pending = new Map();
let keepalive = null;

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

// If the human closes the broker tab mid-run, fail loudly instead of hanging.
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [runId, entry] of pending) {
    if (entry.tabId === tabId) {
      pending.delete(runId);
      entry.reject(new Error('tab_closed_by_user'));
    }
  }
});

async function startRun(run) {
  const spec = SPECS[run.brokerId];
  const flow = { mode: run.mode, steps: spec.flows[run.mode] };
  // Construction gate: throws on any unsafe/malformed flow (e.g. a submit
  // click with no preceding pause_for_human).
  validateFlow(flow);

  const url = run.mode === 'scan' ? spec.searchUrl : spec.optOutUrl;
  const tab = await chrome.tabs.create({ url, active: true });
  const runId = crypto.randomUUID();
  startKeepalive();
  try {
    await waitForTabComplete(tab.id, 30_000);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });

    const result = await new Promise((resolve, reject) => {
      pending.set(runId, { resolve, reject, tabId: tab.id });
      chrome.tabs.sendMessage(
        tab.id,
        { source: 'ghostledger-bg', type: 'run', runId, flow, fields: run.fields },
        (ack) => {
          if (chrome.runtime.lastError) {
            pending.delete(runId);
            reject(new Error(`content_unreachable: ${chrome.runtime.lastError.message}`));
          } else if (!ack || ack.accepted !== true) {
            pending.delete(runId);
            reject(new Error('content_rejected_run'));
          }
        }
      );
    });

    return { v: PROTOCOL_VERSION, type: 'result', ok: true, ...result };
  } finally {
    stopKeepalive();
    pending.delete(runId);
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
