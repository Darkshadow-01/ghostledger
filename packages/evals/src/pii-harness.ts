/**
 * Zero-PII console harness (AGENTS.md test rule).
 *
 * Wraps console.* for the duration of a flow run, capturing every argument
 * as a string so tests can assert that no profile field value ever reaches
 * the logs.
 */

function stringifyArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  try {
    return arg !== null && typeof arg === 'object' ? JSON.stringify(arg) : String(arg);
  } catch {
    return '[unstringifiable]';
  }
}

/**
 * Runs `fn` with console.* captured. Returns every logged string
 * (console output still passes through to the original methods).
 */
export async function captureConsole(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const record = (args: unknown[]): void => {
    for (const a of args) {
      lines.push(stringifyArg(a));
    }
  };

  const originals = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };

  console.log = (...args: unknown[]): void => {
    record(args);
    originals.log(...args);
  };
  console.info = (...args: unknown[]): void => {
    record(args);
    originals.info(...args);
  };
  console.warn = (...args: unknown[]): void => {
    record(args);
    originals.warn(...args);
  };
  console.error = (...args: unknown[]): void => {
    record(args);
    originals.error(...args);
  };
  console.debug = (...args: unknown[]): void => {
    record(args);
    originals.debug(...args);
  };

  try {
    await fn();
  } finally {
    console.log = originals.log;
    console.info = originals.info;
    console.warn = originals.warn;
    console.error = originals.error;
    console.debug = originals.debug;
  }
  return lines;
}

/**
 * Throws with a clear message if any test PII string appears in captured
 * logs (case-insensitive).
 */
export function assertNoPii(logLines: string[], piiStrings: string[]): void {
  const haystack = logLines.join('\n').toLowerCase();
  for (const pii of piiStrings) {
    if (!pii) continue;
    if (haystack.includes(pii.toLowerCase())) {
      throw new Error(`Zero-PII rule violated: captured logs contain "${pii}"`);
    }
  }
}
