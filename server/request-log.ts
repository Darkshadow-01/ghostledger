import type { NextFunction, Request, Response } from 'express';

/**
 * One structured line per request, built from a fixed allowlist.
 *
 * The path is deliberately NOT logged for unmatched requests and the query string
 * is never logged at all: `?email=`, search terms and reset tokens all travel
 * there. A route template (`/api/evidence-blob/:sha256`) is safe because it is
 * application code, not user input.
 */
export interface RequestLogLine {
  ts: string;
  event: 'http_request';
  method: string;
  route: string;
  status: number;
  duration_ms: number;
}

export function buildRequestLogLine(input: {
  method: string;
  route: string | undefined;
  status: number;
  durationMs: number;
  now?: number;
}): RequestLogLine {
  return {
    ts: new Date(input.now ?? Date.now()).toISOString(),
    event: 'http_request',
    method: input.method.slice(0, 10).toUpperCase(),
    route: input.route ?? '(unmatched)',
    status: input.status,
    duration_ms: Math.max(0, Math.round(input.durationMs)),
  };
}

export function requestLogging(sink: (line: RequestLogLine) => void) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const started = Date.now();
    res.on('finish', () => {
      sink(
        buildRequestLogLine({
          method: req.method,
          route: req.route?.path,
          status: res.statusCode,
          durationMs: Date.now() - started,
        })
      );
    });
    next();
  };
}
