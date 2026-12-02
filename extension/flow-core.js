// Flow DSL core: the op vocabulary and the construction-time safety gate.
// Imported by background.js (validates before injecting) and by the eval
// harness. There is deliberately no `solve` op — CAPTCHA/email steps are
// `pause_for_human`, and a submit-shaped click is rejected unless a human
// pause precedes it.

export const OPS = Object.freeze([
  'wait_for',
  'settle',
  'fill',
  'click',
  'extract_match',
  'extract_card',
  'pause_for_human',
  'capture_screenshot',
]);

export const FLOW_MODES = Object.freeze(['scan', 'opt_out']);
export const FILL_FIELDS = Object.freeze([
  'first_name',
  'last_name',
  'email',
  'city',
  'state',
  'profile_url',
]);
export const PAUSE_REASONS = Object.freeze(['captcha', 'email_verify', 'review']);
export const CAPTURE_LABELS = Object.freeze(['before', 'after']);

// Submit-shaped controls: clicking one without a prior human pause is a
// construction error, not a runtime hope.
const SUBMIT_RE = /submit|opt-?out|remove|delete|confirm/i;

export class FlowValidationError extends Error {
  constructor(reason) {
    super(`Invalid flow: ${reason}`);
    this.name = 'FlowValidationError';
    this.reason = reason;
  }
}

/**
 * Throws FlowValidationError when a flow is unsafe or malformed.
 * Returns true when valid. Used by background.js before injection and by
 * evals as the construction gate under test.
 */
export function validateFlow(flow) {
  if (!flow || typeof flow !== 'object') throw new FlowValidationError('not_an_object');
  if (!FLOW_MODES.includes(flow.mode)) throw new FlowValidationError(`bad_mode:${flow.mode}`);
  if (!Array.isArray(flow.steps) || flow.steps.length === 0) {
    throw new FlowValidationError('steps_empty');
  }

  let seenPause = false;
  for (const [i, step] of flow.steps.entries()) {
    if (!step || typeof step !== 'object') throw new FlowValidationError(`step_${i}_not_object`);
    if (!OPS.includes(step.op)) throw new FlowValidationError(`step_${i}_unknown_op:${step.op}`);

    switch (step.op) {
      case 'wait_for':
        if (typeof step.selector !== 'string' || step.selector.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_selector`);
        }
        break;
      case 'settle':
        // A bounded pause after the document is ready: no selector, no action.
        if (step.ms !== undefined && (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 5000)) {
          throw new FlowValidationError(`step_${i}_bad_settle_ms`);
        }
        break;
      case 'fill':
        if (typeof step.selector !== 'string' || step.selector.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_selector`);
        }
        if (!FILL_FIELDS.includes(step.field)) {
          throw new FlowValidationError(`step_${i}_bad_field:${step.field}`);
        }
        break;
      case 'click':
        if (typeof step.selector !== 'string' || step.selector.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_selector`);
        }
        if (step.navigates !== undefined && typeof step.navigates !== 'boolean') {
          throw new FlowValidationError(`step_${i}_bad_navigates`);
        }
        // The gate: submit-shaped clicks need an earlier pause_for_human.
        if (SUBMIT_RE.test(step.selector) && !seenPause) {
          throw new FlowValidationError(`step_${i}_submit_without_human_pause`);
        }
        break;
      case 'extract_match':
        if (typeof step.selector !== 'string' || step.selector.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_selector`);
        }
        break;
      case 'extract_card':
        if (typeof step.selector !== 'string' || step.selector.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_selector`);
        }
        // Bounded: a page cannot make the worker serialize an unbounded DOM.
        if (step.limit !== undefined) {
          if (!Number.isInteger(step.limit) || step.limit < 1 || step.limit > 20) {
            throw new FlowValidationError(`step_${i}_bad_extract_limit`);
          }
        }
        break;
      case 'pause_for_human':
        if (!PAUSE_REASONS.includes(step.reason)) {
          throw new FlowValidationError(`step_${i}_bad_pause_reason:${step.reason}`);
        }
        if (typeof step.prompt !== 'string' || step.prompt.length === 0) {
          throw new FlowValidationError(`step_${i}_bad_pause_prompt`);
        }
        seenPause = true;
        break;
      case 'capture_screenshot':
        if (!CAPTURE_LABELS.includes(step.label)) {
          throw new FlowValidationError(`step_${i}_bad_capture_label:${step.label}`);
        }
        break;
      default:
        // Unreachable while OPS is the allow-list; keeps the no-solve promise
        // local to the interpreter even if this file is ever edited.
        throw new FlowValidationError(`step_${i}_unknown_op:${step.op}`);
    }
  }
  return true;
}
