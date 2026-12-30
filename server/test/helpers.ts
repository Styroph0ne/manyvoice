import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { defaults, type Config } from '../src/config.ts';
import { now, type NostrEvent } from '../../shared/protocol.ts';
import { startServer } from '../src/server.ts';

export async function server(t: TestContext, config: Partial<Config> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manyvoice-'));
  const running = await startServer({ ...defaults, host: '127.0.0.1', port: 0, dataDir, ...config });
  t.after(async () => { await running.stop(); rmSync(dataDir, { recursive: true, force: true }); });
  return { ...running, dataDir, http: `http://127.0.0.1:${running.port}`, ws: `ws://127.0.0.1:${running.port}` };
}

export function person() {
  const secret = generateSecretKey();
  const id = getPublicKey(secret);
  const sign = (kind: number, content = '', tags: string[][] = [], created_at = now()) =>
    JSON.parse(JSON.stringify(finalizeEvent({ kind, content, tags, created_at }, secret))) as NostrEvent;
  return { secret, id, sign, say: (text: string, tags: string[][] = [], at?: number) => sign(1, text, tags, at) };
}

/** A bare connection that records everything the server says. */
export async function connect(t: TestContext, url: string) {
  const socket = new WebSocket(url);
  const heard: any[] = [];
  const waiting = new Set<() => void>();
  socket.onmessage = (m) => { heard.push(JSON.parse(m.data)); waiting.forEach((check) => check()); };
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  t.after(() => socket.close());

  const until = (test: (m: any) => boolean) => new Promise<any>((ok, fail) => {
    const timer = setTimeout(() => { waiting.delete(check); fail(new Error(`Nothing matching arrived. Heard: ${JSON.stringify(heard).slice(0, 400)}`)); }, 3000);
    const check = () => { const m = heard.find(test); if (m) { clearTimeout(timer); waiting.delete(check); heard.splice(heard.indexOf(m), 1); ok(m); } };
    waiting.add(check);
    check();
  });
  const send = (...message: unknown[]) => socket.send(JSON.stringify(message));
  let n = 0;
  return {
    send, until, heard, raw: (text: string) => socket.send(text),
    async post(e: any) { send('EVENT', e); const [, , ok, why] = await until((m) => m[0] === 'OK' && m[1] === e.id); return { ok, why }; },
    async ask(...filters: any[]) {
      const sub = `q${n++}`;
      send('REQ', sub, ...filters);
      const end = await until((m) => (m[0] === 'EOSE' || m[0] === 'CLOSED') && m[1] === sub);
      const found = heard.filter((m) => m[0] === 'EVENT' && m[1] === sub).map((m) => m[2] as NostrEvent);
      send('CLOSE', sub);
      return Object.assign(found, { closed: end[0] === 'CLOSED' ? (end[2] as string) : '' });
    },
  };
}
