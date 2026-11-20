import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAllSpecs } from './spec-loader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../../../fixtures');

export interface FixtureServer {
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
  getUrlRewriteMap: (flowKind: 'search' | 'opt_out') => Record<string, string>;
}

/** A `/search` submit carries the fixture page as referer — its first path
 *  segment (`/<id>/...`) selects the broker's results fixture. */
function searchFixtureFor(referer: string): string | null {
  let segment: string | undefined;
  try {
    segment = new URL(referer).pathname.split('/')[1];
  } catch {
    return null;
  }
  if (!segment) return null;
  const candidate = path.join(FIXTURES_DIR, segment, 'search-results.html');
  return fs.existsSync(candidate) ? candidate : null;
}

/** Maps a request to its fixture file; '' marks a traversal attempt. */
function resolveFixtureFile(reqUrl: URL, referer: string): string {
  let filePath = path.join(FIXTURES_DIR, reqUrl.pathname);
  if (reqUrl.pathname === '/search') {
    filePath = searchFixtureFor(referer) ?? filePath;
  }
  if (!filePath.startsWith(FIXTURES_DIR)) return '';
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'optout-page.html');
  }
  return filePath;
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const filePath = resolveFixtureFile(reqUrl, req.headers.referer ?? '');

    // Prevent directory traversal
    if (filePath === '') {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath);
    const contentType =
      ext === '.html'
        ? 'text/html'
        : ext === '.png'
          ? 'image/png'
          : ext === '.json'
            ? 'application/json'
            : 'text/plain';

    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to obtain server address');
  }

  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const close = (): Promise<void> => {
    return new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  };

  const getUrlRewriteMap = (flowKind: 'search' | 'opt_out'): Record<string, string> => {
    const filename = flowKind === 'search' ? 'search-results.html' : 'optout-page.html';
    const map: Record<string, string> = {};
    for (const spec of loadAllSpecs()) {
      map[new URL(spec.url_base).hostname] = `${baseUrl}/${spec.id}/${filename}`;
    }
    return map;
  };

  return { port, baseUrl, close, getUrlRewriteMap };
}
