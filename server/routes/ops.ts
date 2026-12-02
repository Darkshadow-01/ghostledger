import type { NextFunction, Request, Response } from 'express';
import { lookupBreachesStateless } from '../exposure.ts';
import { readDbHealth } from '../db-health.ts';
import { type AuthenticatedRequest, type ServerContext } from '../app-context.ts';

export function registerOpsRoutes(ctx: ServerContext): void {
  const { app, env, store, logEvent, exposureRateLimiter, requireAuth } = ctx;

  // Health & security posture endpoint (never leaks secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    const db = readDbHealth(env.dbPath);
    if (db.alerts.length > 0) {
      logEvent({
        eventType: 'db_health_warning',
        severity: 'warning',
        ipAddress: '127.0.0.1',
        userAgent: 'health-check',
        summary: db.alerts.join(' '),
      });
    }
    res.json({
      ok: true,
      httpsEnforced: env.enforceHttps,
      securityHeaders: true,
      parameterizedSql: true,
      rateLimiting: true,
      envClean: env.suspiciousViteVars.length === 0,
      db: { dbBytes: db.db_bytes, walBytes: db.wal_bytes, alerts: db.alerts.length },
    });
  });
  // Security monitoring feed for authenticated user
  app.get('/api/security/events', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const events = store.getSecurityEventsForUser(req.authUser!.id, 25);
    const blockedProbes24h = store.getBlockedProbeCountLast24h();

    res.json({
      events,
      posture: {
        httpsEnforced: env.enforceHttps,
        cspActive: true,
        csrfActive: true,
        corsRestricted: true,
        rateLimitingActive: true,
        parameterizedSql: true,
        httpOnlySessionCookies: true,
        envHealthy: env.suspiciousViteVars.length === 0,
        blockedProbes24h,
      },
    });
  });
  // Stateless Have I Been Pwned breach proxy (never logs or persists queried email)
  app.get(
    '/api/exposure/breaches',
    exposureRateLimiter,
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const email = typeof req.query.email === 'string' ? req.query.email : '';
      const result = await lookupBreachesStateless({
        email,
        hibpApiKey: env.hibpApiKey,
      });
      if ('retryAfter' in result && result.retryAfter) {
        res.setHeader('Retry-After', result.retryAfter);
      }
      res.status(result.status).json(result.body);
    }
  );
}
