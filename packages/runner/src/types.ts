import type { Step, PauseStep, SelectorStep, BrokerSpec } from '@ghostledger/core';

export type PauseReason = 'captcha' | 'identity_verification' | 'final_submit' | 'email_check';

export interface PauseContext {
  brokerId: string;
  stepIndex: number;
  reason: PauseReason;
  instruction: string;
  screenshotBefore: string;
}

export interface PauseResult {
  action: 'continue' | 'abort';
  userNotes?: string;
}

export type PauseForHuman = (ctx: PauseContext) => Promise<PauseResult>;

export interface RunnerProfile {
  name_first: string;
  name_last: string;
  city: string;
  state: string;
  email: string;
  phone?: string;
  profile_url?: string;
  dob_year?: number;
  dob_month?: number;
  dob_day?: number;
}

export interface StepExecutionResult {
  stepIndex: number;
  action: Step['action'];
  description: string;
  selector?: string;
  durationMs: number;
  screenshotPath?: string;
  paused?: boolean;
  success: boolean;
  error?: string;
}

export interface FlowExecutionResult {
  brokerId: string;
  flowKind: 'search' | 'opt_out';
  completed: boolean;
  aborted: boolean;
  /** Search flows only: result of found_if classification ('found' | 'not_found').
   *  Undefined for opt_out flows. */
  listingState?: 'found' | 'not_found' | undefined;
  steps: StepExecutionResult[];
  error?: string;
  evidencePaths: string[];
}
