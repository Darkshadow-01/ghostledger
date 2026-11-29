import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseDir = path.join('/tmp/opencode', `gl-proxytopo-${process.pid}`);

interface Deployment {
  label: string;
  child: ChildProcess;
  appPort: number;
  dbPath: string;
  origin: string;
}

async function spawnApp(label: string, port: number, trustProxy: string): Promise<Deployment> {
  const dbPath = path.join(baseDir, `${label}.db`);
  const origin = `http://localhost:${port}`;
  const child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      // Not production: ENFORCE_HTTPS follows NODE_ENV, and this harness speaks plain HTTP.
      PORT: String(port),
      APP_URL: origin,
      DB_PATH: dbPath,
      TRUST_PROXY: trustProxy,
      ENFORCE_HTTPS: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (log += c.toString()));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${origin}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`${label} never became ready:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  return { label, child, appPort: port, dbPath, origin };
}

/** A real forwarding hop: appends the peer address to X-Forwarded-For like every reverse proxy. */
async function startReverseProxy(
  listenPort: number,
  appPort: number
): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const headers: Record<string, string | string[] | undefined> = { ...req.headers };
    const prior = req.headers['x-forwarded-for'];
    const peer = req.socket.remoteAddress || '127.0.0.1';
    headers['x-forwarded-for'] = prior ? `${String(prior)}, ${peer}` : peer;
    headers['x-forwarded-proto'] = 'http';
    headers.host = `localhost:${appPort}`;
    const upstream = http.request(
      { host: '127.0.0.1', port: appPort, path: req.url, method: req.method, headers },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(listenPort, '127.0.0.1', resolve));
  return server;
}

async function getCreds(origin: string): Promise<{ seed: string; csrf: string }> {
  const res = await fetch(`${origin}/api/auth/session`, { headers: { origin } });
  const seed = /gl_csrf_seed=([^;]+)/.exec(res.headers.get('set-cookie') || '')?.[1] ?? '';
  const body = (await res.json()) as { csrfToken: string };
  return { seed, csrf: body.csrfToken };
}

function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function failedLoginIps(dbPath: string): string[] {
  const db = new DatabaseSync(dbPath);
  const rows = db
    .prepare("SELECT DISTINCT ip_address FROM security_events WHERE event_type = 'auth_failed'")
    .all() as Array<{ ip_address: string }>;
  db.close();
  return rows.map((r) => normalizeIp(r.ip_address));
}

/** 12 failures (window max) with a distinct client-supplied X-Forwarded-For on each. */
async function attemptLoginsThroughProxy(
  proxyPort: number,
  origin: string,
  attempts: number
): Promise<number[]> {
  const creds = await getCreds(origin);
  const statuses: number[] = [];
  for (let i = 1; i <= attempts; i++) {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/api/auth/signin`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'x-csrf-token': creds.csrf,
        cookie: `gl_csrf_seed=${creds.seed}`,
        'x-forwarded-for': `203.0.113.${i}`, // attacker-supplied, proxy will append the real peer
      },
      body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong-password-1' }),
    });
    statuses.push(res.status);
  }
  return statuses;
}

let proxy: http.Server;
let proxyPort = 0;
let proxied: Deployment;
const proxies: http.Server[] = [];
const children: ChildProcess[] = [];

before(async () => {
  fs.mkdirSync(baseDir, { recursive: true });
  // Deployment A: shipped default for one proxy hop.
  proxied = await spawnApp('hop1', 8600 + (process.pid % 100), '1');
  children.push(proxied.child);
  proxyPort = proxied.appPort + 500;
  proxy = await startReverseProxy(proxyPort, proxied.appPort);
  proxies.push(proxy);
});

after(() => {
  for (const c of children) c?.kill('SIGTERM');
  for (const p of proxies) p.close();
  fs.rmSync(baseDir, { recursive: true, force: true });
});

describe('TRUST_PROXY against a real reverse-proxy topology', () => {
  it('keys the rate limiter on the proxy-attested client, ignoring client X-Forwarded-For (1 hop)', async () => {
    const statuses = await attemptLoginsThroughProxy(proxyPort, proxied.origin, 13);
    assert.equal(statuses[12], 429, `13th attempt must be limited; got ${statuses.join(',')}`);
    assert.ok(
      statuses.slice(0, 12).every((s) => s !== 429),
      `first 12 attempts inside window; got ${statuses.join(',')}`
    );

    const ips = failedLoginIps(proxied.dbPath);
    assert.equal(ips.length, 1, `one attested client IP expected, got: ${ips.join(', ')}`);
    assert.ok(
      !ips[0].startsWith('203.0.113.'),
      `client-supplied X-Forwarded-For must never become req.ip, got ${ips[0]}`
    );
  });

  it('documents why TRUST_PROXY=true must never be a default (leftmost entry wins)', async () => {
    // Same topology, explicit `true`: Express honors the LEFTMOST entry, which the client writes.
    const trustingAll = await spawnApp('trustall', 8750 + (process.pid % 100), 'true');
    children.push(trustingAll.child);
    const ownProxyPort = trustingAll.appPort + 500;
    const ownProxy = await startReverseProxy(ownProxyPort, trustingAll.appPort);
    proxies.push(ownProxy);

    const statuses = await attemptLoginsThroughProxy(ownProxyPort, trustingAll.origin, 3);
    assert.ok(
      statuses.every((s) => s === 401),
      `all attempts must reach the auth handler (401), got ${statuses.join(',')}`
    );

    const ips = failedLoginIps(trustingAll.dbPath);
    assert.equal(ips.length, 3, `each spoofed value becomes req.ip; got: ${ips.join(', ')}`);
    for (const ip of ips) {
      assert.ok(ip.startsWith('203.0.113.'), `expected attacker-chosen IPs, got ${ips.join(', ')}`);
    }
  });
});
