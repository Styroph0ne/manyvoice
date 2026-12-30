import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { APP_POLICY } from '../../shared/policy.ts';
import type { Config } from './config.ts';
import { Files } from './files.ts';
import { Relay } from './relay.ts';
import { Store } from './store.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

/** One program that is a relay, a photo and video host, and a copy of the website, all at the same address. */
export async function startServer(config: Config) {
  const store = new Store(config.dataDir);
  const relay = new Relay(config, store);
  const files = new Files(config, store);

  const addressOf = (req: IncomingMessage) =>
    (config.behindProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim()) || req.socket.remoteAddress || '';
  const baseUrl = (req: IncomingMessage) => config.publicUrl.replace(/\/$/, '') || `http://${req.headers.host}`;

  const json = (res: ServerResponse, value: unknown, type = 'application/json') => {
    res.writeHead(200, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(value));
  };

  async function website(res: ServerResponse, path: string) {
    const wanted = normalize(join(config.webDir, path === '/' ? 'index.html' : path));
    const inside = wanted.startsWith(normalize(config.webDir) + sep);
    const body = inside ? await readFile(wanted).catch(() => null) : null;
    if (!body) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end(path === '/' ? 'The web app has not been built yet. Run: npm run build' : 'Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(wanted)] ?? 'application/octet-stream', 'Content-Security-Policy': `${APP_POLICY}; frame-ancestors 'none'`, 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }).end(body);
  }

  const http = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname);
      if (path === '/' && req.headers.accept?.includes('application/nostr+json')) {
        return json(res, {
          name: config.name, description: config.description, contact: config.contact || undefined, software: 'manyvoice', version: '0.1.0',
          supported_nips: [1, 9, 11, 17, 28, 40, 42, 50, 59],
          limitation: { max_message_length: config.maxPostBytes * 2, max_subscriptions: 60, max_limit: 500, auth_required: false, payment_required: false, restricted_writes: config.onlyPeople.length > 0 },
        }, 'application/nostr+json');
      }
      if (path === '/manyvoice.json') {
        return json(res, { name: config.name, description: config.description, files: config.acceptFiles, maxFileBytes: config.maxFileBytes, servers: config.suggestedServers });
      }
      if (await files.handle(req, res, path, baseUrl(req))) return;
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      await website(res, path);
    } catch (error) {
      if (!(error instanceof URIError)) console.error('Request failed:', error);
      if (!res.headersSent) res.writeHead(error instanceof URIError ? 400 : 500);
      res.end();
    }
  });
  http.on('upgrade', (req, socket, head) => relay.accept(req, socket, head, addressOf(req)));
  await new Promise<void>((done, fail) => { http.once('error', fail); http.listen(config.port, config.host, done); });

  const cleaner = setInterval(() => store.dropExpired(), 60000);
  cleaner.unref();
  let stopping: Promise<void> | null = null;
  return {
    port: (http.address() as AddressInfo).port, store, relay,
    stop: () => (stopping ??= (async () => {
      clearInterval(cleaner);
      relay.close();
      const closed = new Promise((done) => http.close(done));
      http.closeAllConnections();
      await closed;
      store.close();
    })()),
  };
}
