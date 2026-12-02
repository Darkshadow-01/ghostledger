// Content script: executes a pre-validated flow against the live broker DOM.
// Classic script (injected via chrome.scripting.executeScript files) — no ES
// imports by platform constraint; flow safety is enforced in background.js via
// flow-core.validateFlow before injection, and this script only accepts run
// messages from the extension itself (sender.id check), never from pages.

const BG_SOURCE = 'ghostledger-content';
const DEFAULT_TIMEOUT_MS = 10_000;

let running = false;
/** Distinguishes successive overlays with the same id — a pause overlay can be
 * replaced by the next one in the same tick, so "detached" must be scoped to
 * the instance the human actually resumed. */
let overlaySeq = 0;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (!msg || msg.source !== 'ghostledger-bg') return false;
  if (msg.type !== 'run' && msg.type !== 'resume') return false;
  if (running) {
    sendResponse({ accepted: false, error: 'run_already_in_progress' });
    return false;
  }
  running = true;
  sendResponse({ accepted: true });

  // A resume arrives after a navigation: same run, later step, and the progress
  // the worker accumulated before this document existed.
  const fromStep = msg.type === 'resume' && Number.isInteger(msg.fromStep) ? msg.fromStep : 0;
  runFlow(msg.runId, msg.flow, msg.fields ?? {}, fromStep, msg.progress ?? {})
    .then((result) => {
      chrome.runtime.sendMessage({ source: BG_SOURCE, type: 'flow-done', runId: msg.runId, result });
    })
    .catch((err) => {
      chrome.runtime.sendMessage({
        source: BG_SOURCE,
        type: 'flow-error',
        runId: msg.runId,
        error: String(err?.message ?? err).slice(0, 500),
      });
    })
    .finally(() => {
      running = false;
    });
  return false;
});

/**
 * Executes a pre-validated flow against the live DOM.
 *
 * `fromStep` > 0 means this document inherited the run: the previous page is
 * gone, so the loop starts where the worker last recorded progress and seeds
 * the accumulated result from `progress`.
 */
async function runFlow(runId, flow, fields, fromStep = 0, progress = {}) {
  const evidence = [];
  /** Candidate cards for the SPA-side matcher; never persisted (bounded, transient). */
  const cards = [];
  const pausedFor = Array.isArray(progress.pausedFor) ? [...progress.pausedFor] : [];
  let found = progress.found === true;
  let profileUrl = typeof progress.profileUrl === 'string' ? progress.profileUrl : '';
  let captureBlocked = progress.captureBlocked === true;

  const snapshot = () => ({ found, profileUrl, pausedFor, captureBlocked });
  // Resolves once the worker has the update (or immediately if it is gone):
  // progress must be durable BEFORE a step that can destroy this document.
  const report = (type, index, extra = {}) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { source: BG_SOURCE, type, runId, stepIndex: index, progress: snapshot(), ...extra },
          () => {
            void chrome.runtime.lastError; // worker asleep: the flow still runs
            resolve();
          }
        );
      } catch {
        resolve();
      }
    });

  for (let i = fromStep; i < flow.steps.length; i += 1) {
    const step = flow.steps[i];
    try {
      switch (step.op) {
        case 'wait_for':
          await waitFor(step.selector, step.timeoutMs ?? DEFAULT_TIMEOUT_MS);
          break;
        case 'settle':
          await settle(step.ms ?? 2000);
          break;
        case 'fill': {
          const value = fields[step.field];
          if (value === undefined || value === '') break; // optional field left blank
          fillField(await mustFind(step.selector), value);
          break;
        }
        case 'click': {
          // A submit that navigates destroys this script mid-click: commit the
          // step BEFORE clicking so the next document resumes after it instead
          // of submitting twice.
          if (step.navigates) await report('step', i + 1);
          click(await mustFind(step.selector));
          break;
        }
        case 'extract_card': {
          const els = Array.from(document.querySelectorAll(step.selector)).slice(
            0,
            step.limit ?? 10
          );
          if (els.length === 0 && !step.optional) {
            throw new Error(`extract_no_match:${step.selector}`);
          }
          const seen = new Set(cards.map((card) => `${card.profileUrl}|${card.text.slice(0, 80)}`));
          for (const el of els) {
            const text = (el.innerText || el.textContent || '').trim().slice(0, 2000);
            if (!text) continue;
            const href = el.querySelector('a[href^="https://"]')?.href ?? '';
            const key = `${href}|${text.slice(0, 80)}`;
            // Generic selectors match nested containers; send each card once.
            if (seen.has(key)) continue;
            seen.add(key);
            cards.push({ text, profileUrl: href });
            found = true;
            if (href && !profileUrl) profileUrl = href;
          }
          break;
        }
        case 'extract_match': {
          const el = document.querySelector(step.selector);
          if (el) {
            found = true;
            const resolved = resolveProfileUrl(el);
            if (resolved) profileUrl = resolved;
          } else if (!step.optional) {
            throw new Error(`extract_no_match:${step.selector}`);
          }
          break;
        }
        case 'capture_screenshot': {
          // null = the human did not grant capture access; the run still
          // completes and the SPA falls back to its existing upload flow.
          const dataUrl = await captureViewport();
          if (dataUrl) evidence.push({ label: step.label, dataUrl });
          else captureBlocked = true;
          break;
        }
        case 'pause_for_human':
          // Persist the pause first: if the human's action navigates the page,
          // the worker treats the navigation as the completed step.
          await report('paused', i);
          await pauseForHuman(step, pausedFor);
          break;
        default:
          throw new Error(`unknown_op:${step.op}`);
      }
      if (step.op !== 'click' || !step.navigates) await report('step', i + 1);
    } catch (err) {
      throw new Error(`step_${i}_${step.op}: ${err?.message ?? err}`);
    }
  }

  return { found, profileUrl, evidence, pausedFor, captureBlocked, cards };
}

// --- DOM adapter -------------------------------------------------------------

function mustFind(selector) {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`not_found:${selector}`);
  return el;
}

/** Wait for the document to finish loading, then let client-rendered results settle. */
function settle(ms) {
  const delay = (wait) => new Promise((resolve) => setTimeout(resolve, wait));
  if (document.readyState === 'complete') return delay(ms);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.min(ms + 1000, 6000));
    const onLoad = () => {
      cleanup();
      delay(ms).then(resolve);
    };
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('load', onLoad);
    };
    window.addEventListener('load', onLoad, { once: true });
  });
}

function waitFor(selector, timeoutMs) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(selector);
    if (existing) {
      resolve(existing);
      return;
    }
    const observer = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) {
        cleanup();
        resolve(el);
      }
    });
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timeout:${selector}`));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      observer.disconnect();
    };
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
}

function fillField(el, value) {
  // Per-host connector (React/Vue forms) when one was injected for this page.
  const connector = globalThis.GL_CONNECTORS?.[location.hostname];
  if (typeof connector === 'function') {
    connector(el, value);
    return;
  }
  if (el instanceof HTMLTextAreaElement) el.value = value;
  else if (el instanceof HTMLInputElement) el.value = value;
  else if (el.isContentEditable) el.textContent = value;
  else throw new Error('not_editable');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function click(el) {
  el.click();
}

function resolveProfileUrl(el) {
  const anchor = el.closest('a') ?? el.querySelector('a');
  const href = anchor?.getAttribute('href') ?? el.getAttribute('href');
  if (!href) return '';
  try {
    return new URL(href, location.href).href;
  } catch {
    return '';
  }
}

async function captureViewport() {
  const resp = await chrome.runtime.sendMessage({ source: BG_SOURCE, type: 'capture' });
  if (resp?.ok) return resp.dataUrl;
  if (resp?.reason !== 'needs_invocation') {
    throw new Error(`capture_failed:${resp?.error ?? 'no_response'}`);
  }
  // Chrome gates captureVisibleTab on <all_urls> or a per-tab activeTab grant,
  // and the grant only comes from a real toolbar/context-menu gesture. We
  // refuse <all_urls>, so the human makes that gesture, we retry once, and a
  // still-blocked capture degrades to captureBlocked (SPA upload fallback).
  await captureGrantOverlay();
  const retry = await chrome.runtime.sendMessage({ source: BG_SOURCE, type: 'capture' });
  return retry?.ok ? retry.dataUrl : null;
}

// --- The human gate ----------------------------------------------------------

/**
 * Builds the overlay the page cannot answer. It is a corner panel, not a
 * fullscreen modal: during a pause the human has to work the page itself
 * (click the CAPTCHA widget, open the email link), so covering it would make
 * the pause unsolvable. Callers wire focus and the resume action; there is no
 * auto-resume, no timeout-to-resume, and no programmatic bypass — by design.
 */
function makeOverlay({ id, ariaLabel, badgeText, promptText, buttonId, buttonText }) {
  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.dataset.glSeq = String(++overlaySeq);
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', ariaLabel);
  overlay.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:340px;' +
    'font-family:ui-sans-serif,system-ui,sans-serif;';

  const card = document.createElement('div');
  card.style.cssText =
    'padding:16px 18px;border-radius:12px;background:#12151b;' +
    'color:#e8eaed;border:1px solid #2a2f3a;box-shadow:0 12px 40px rgba(0,0,0,.5);';

  const badge = document.createElement('p');
  badge.style.cssText =
    'margin:0 0 8px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;' +
    'color:#8ab4f8;font-weight:600;';
  badge.textContent = badgeText;

  const prompt = document.createElement('p');
  prompt.style.cssText = 'margin:0 0 16px;font-size:14px;line-height:1.5;color:#e8eaed;';
  prompt.textContent = promptText;

  // The Resume button lives in a closed shadow root: page script cannot reach
  // it (querySelector/getElementById/shadowRoot all come up empty), so only a
  // real user gesture — or CDP test input — can produce a trusted click.
  const buttonHost = document.createElement('div');
  const shadow = buttonHost.attachShadow({ mode: 'closed' });
  const button = document.createElement('button');
  button.type = 'button';
  button.id = buttonId;
  button.textContent = buttonText;
  button.style.cssText =
    'width:100%;min-height:40px;border:0;border-radius:8px;cursor:pointer;' +
    'background:#8ab4f8;color:#0b1220;font-size:13px;font-weight:600;';
  shadow.append(button);

  card.append(badge, prompt, buttonHost);
  overlay.append(card);
  return { overlay, button };
}

/** Resolves only when the human asks for the screenshot to be retried. */
function captureGrantOverlay() {
  return new Promise((resolve) => {
    const { overlay, button } = makeOverlay({
      id: 'ghostledger-capture',
      ariaLabel: 'GhostLedger needs screenshot access',
      badgeText: 'GhostLedger · evidence capture',
      promptText:
        'Chrome only allows screenshots after you click the GhostLedger icon in the ' +
        'browser toolbar. Click it now, then Resume to retry. Continuing without it ' +
        'just means you upload the evidence file manually instead.',
      buttonId: 'ghostledger-capture-resume',
      buttonText: 'Resume — retry screenshot',
    });
    document.documentElement.append(overlay);
    button.focus();
    button.addEventListener('click', (event) => {
      if (!event.isTrusted) return; // P0-3: page-synthesized clicks never resume
      overlay.remove();
      resolve(undefined);
    });
  });
}

/**
 * Renders a panel the page cannot pre-answer, resolving only when the human
 * clicks Resume. The panel never blocks the page — the human works the page
 * during the pause — and nothing but Resume ends it: no auto-resume, no
 * timeout-to-resume, no programmatic bypass, by design.
 */
function pauseForHuman(step, pausedFor) {
  return new Promise((resolve) => {
    pausedFor.push(step.reason);
    const { overlay, button } = makeOverlay({
      id: 'ghostledger-pause',
      ariaLabel: 'GhostLedger needs your input',
      badgeText: `GhostLedger · human step · ${step.reason}`,
      promptText: step.prompt,
      buttonId: 'ghostledger-resume',
      buttonText: 'I completed this step — resume',
    });
    document.documentElement.append(overlay);

    // Focus is forced onto Resume so the page's own handlers can't swallow it.
    button.focus();
    button.addEventListener('click', (event) => {
      if (!event.isTrusted) return; // P0-3: page-synthesized clicks never resume
      overlay.remove();
      resolve(undefined);
    });
  });
}
