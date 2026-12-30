import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { verifyEvent } from 'nostr-tools/pure';
import type { Config } from './config.ts';
import { isWellFormed, now, tagValue } from '../../shared/protocol.ts';
import type { Store } from './store.ts';

const METHODS = { file: 'GET, HEAD, DELETE, OPTIONS', upload: 'PUT, OPTIONS' };
const FILE_PATH = /^\/([0-9a-f]{64})(\.[a-z0-9]{1,8})?$/;

class Refusal extends Error {
  status: number;
  constructor(status: number, reason: string) { super(reason); this.status = status; }
}

/** Reads and ignores the rest of a refused upload. Hanging up halfway would hide the reason from the sender. */
const ignoreRest = (req: IncomingMessage, limit: number) => new Promise<void>((done) => {
  if (req.readableEnded || req.destroyed) return done();
  const timer = setTimeout(done, 60000);
  const finish = () => { clearTimeout(timer); done(); };
  req.on('data', (part: Buffer) => { if ((limit -= part.length) < 0) finish(); }).once('end', finish).once('close', finish).once('error', finish);
});

/** Works out the type from the bytes themselves, so a web page can't be passed off as a photo. */
export function detectType(b: Buffer): [type: string, ext: string] | null {
  const text = (from: number, to: number) => b.toString('latin1', from, to);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return ['image/png', 'png'];
  if (text(0, 4) === 'GIF8') return ['image/gif', 'gif'];
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return ['image/webp', 'webp'];
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return ['audio/wav', 'wav'];
  if (text(4, 8) === 'ftyp') {
    const brand = text(8, 12);
    if (brand.startsWith('avif')) return ['image/avif', 'avif'];
    if (brand.startsWith('M4A')) return ['audio/mp4', 'm4a'];
    if (brand.startsWith('qt')) return ['video/quicktime', 'mov'];
    return /^(hei|mif|msf)/.test(brand) ? null : ['video/mp4', 'mp4'];
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return ['video/webm', 'webm'];
  if (text(0, 4) === 'OggS') return ['audio/ogg', 'ogg'];
  if (text(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return ['audio/mpeg', 'mp3'];
  return null;
}

/** Stores photos and video by fingerprint (the Blossom protocol), so any server can hold the same file. */
export class Files {
  private config: Config;
  private store: Store;
  private dir: string;

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    this.dir = join(config.dataDir, 'files');
    mkdirSync(join(this.dir, 'incoming'), { recursive: true });
  }

  pathOf(hash: string) { return join(this.dir, hash.slice(0, 2), hash); }

  /** Returns false when the address has nothing to do with files. */
  async handle(req: IncomingMessage, res: ServerResponse, path: string, baseUrl: string): Promise<boolean> {
    const match = FILE_PATH.exec(path);
    const isUpload = path === '/upload';
    if (!match && !isUpload) return false;
    const methods = isUpload ? (this.config.acceptFiles ? METHODS.upload : 'OPTIONS') : METHODS.file;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Allow, X-Reason, Content-Length, Content-Range');
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { Allow: methods, 'Access-Control-Allow-Methods': methods, 'Access-Control-Allow-Headers': 'Authorization, *', 'Access-Control-Max-Age': '86400' });
        res.end();
      } else if (!methods.split(', ').includes(req.method ?? '')) {
        res.setHeader('Allow', methods);
        throw new Refusal(405, 'That is not possible here');
      } else if (isUpload) await this.upload(req, res, baseUrl);
      else if (req.method === 'DELETE') this.erase(req, res, match![1], baseUrl);
      else await this.serve(req, res, match![1]);
    } catch (error) {
      if (!(error instanceof Refusal)) console.error('File request failed:', error);
      if (res.headersSent) { res.destroy(); return true; }
      if (isUpload) await ignoreRest(req, this.config.maxFileBytes);
      const [status, reason] = error instanceof Refusal ? [error.status, error.message] : [500, 'Something went wrong here'];
      res.writeHead(status, { 'X-Reason': reason, 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ message: reason }));
    }
    return true;
  }

  /** Checks the signed permission slip a person's app sends with an upload or removal. */
  private permission(req: IncomingMessage, action: string, baseUrl: string) {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Nostr' || !token) throw new Refusal(401, 'Sign in to do that');
    let e: any;
    try { e = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')); } catch { throw new Refusal(401, 'The permission could not be read'); }
    const servers = isWellFormed(e) ? e.tags.filter((t: string[]) => t[0] === 'server').map((t: string[]) => t[1]) : [];
    const valid = isWellFormed(e) && e.kind === 24242 && e.created_at <= now() + 60 && Number(tagValue(e, 'expiration')) > now()
      && tagValue(e, 't') === action && (!servers.length || servers.includes(new URL(baseUrl).hostname)) && verifyEvent(e);
    if (!valid) throw new Refusal(401, 'The permission is not valid');
    if (this.store.isBlocked('person', e.pubkey)) throw new Refusal(403, 'You can not add files on this server');
    const { onlyPeople } = this.config;
    if (onlyPeople.length && !onlyPeople.includes(e.pubkey)) throw new Refusal(403, 'This server is for invited people');
    return { person: e.pubkey as string, hashes: e.tags.filter((t: string[]) => t[0] === 'x').map((t: string[]) => t[1]) as string[] };
  }

  private async upload(req: IncomingMessage, res: ServerResponse, baseUrl: string) {
    const { person, hashes } = this.permission(req, 'upload', baseUrl);
    const { maxFileBytes, maxBytesPerPerson, maxStorageBytes } = this.config;
    const declared = Number(req.headers['content-length'] ?? 0);
    const room = Math.min(maxBytesPerPerson - this.store.bytesUsed(person), maxStorageBytes - this.store.bytesUsed());
    if (declared > maxFileBytes) throw new Refusal(413, `Files can be up to ${Math.floor(maxFileBytes / 1048576)} MB here`);
    if (declared > room) throw new Refusal(413, 'There is no room left for this file here');

    const incoming = join(this.dir, 'incoming', randomUUID());
    const digest = createHash('sha256');
    let size = 0;
    let start = Buffer.alloc(0);
    try {
      await pipeline(req, async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > maxFileBytes || size > room) throw new Refusal(413, 'That file is too big for this server');
          if (start.length < 32) start = Buffer.concat([start, chunk.subarray(0, 32)]);
          digest.update(chunk);
          yield chunk;
        }
      }, createWriteStream(incoming));
      const hash = digest.digest('hex');
      const stated = req.headers['x-sha-256'];
      if (stated && stated !== hash) throw new Refusal(409, 'The file changed on its way here');
      if (!hashes.includes(hash)) throw new Refusal(401, 'The permission is for a different file');
      if (this.store.isBlocked('file', hash)) throw new Refusal(403, 'This server does not accept that file');
      const kind = start.length >= 12 ? detectType(start) : null;
      if (!kind) throw new Refusal(415, 'Only photos, video and audio are accepted');
      const existing = this.store.file(hash);
      if (!existing) {
        mkdirSync(join(this.dir, hash.slice(0, 2)), { recursive: true });
        await rename(incoming, this.pathOf(hash));
      }
      const row = existing ?? { hash, type: kind[0], size, uploaded: now() };
      this.store.addFile(row, person);
      res.writeHead(existing ? 200 : 201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: `${baseUrl}/${hash}.${kind[1]}`, sha256: hash, size: row.size, type: row.type, uploaded: row.uploaded }));
    } finally { rmSync(incoming, { force: true }); }
  }

  private erase(req: IncomingMessage, res: ServerResponse, hash: string, baseUrl: string) {
    const { person, hashes } = this.permission(req, 'delete', baseUrl);
    if (!hashes.includes(hash)) throw new Refusal(401, 'The permission is for a different file');
    const result = this.store.dropFileOwner(hash, person);
    if (result === 'not yours') throw new Refusal(404, 'You have no such file here');
    if (result === 'erase') rmSync(this.pathOf(hash), { force: true });
    res.writeHead(204).end();
  }

  private async serve(req: IncomingMessage, res: ServerResponse, hash: string) {
    const row = this.store.file(hash);
    if (!row || this.store.isBlocked('file', hash)) throw new Refusal(404, 'That file is not here');
    const headers: Record<string, string | number> = {
      'Content-Type': row.type, 'Accept-Ranges': 'bytes', ETag: `"${hash}"`, 'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin',
    };
    let [from, to] = [0, row.size - 1];
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    const partial = !!range && (range[1] !== '' || range[2] !== '');
    if (partial) {
      if (range[1] === '') from = Math.max(0, row.size - Number(range[2]));
      else { from = Number(range[1]); if (range[2] !== '') to = Math.min(to, Number(range[2])); }
      if (from > to) { res.setHeader('Content-Range', `bytes */${row.size}`); throw new Refusal(416, 'That part of the file does not exist'); }
      headers['Content-Range'] = `bytes ${from}-${to}/${row.size}`;
    }
    headers['Content-Length'] = to - from + 1;
    if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return; }
    res.writeHead(partial ? 206 : 200, headers);
    await pipeline(createReadStream(this.pathOf(hash), { start: from, end: to }), res).catch((error) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; // the viewer left, which is fine
    });
  }
}
