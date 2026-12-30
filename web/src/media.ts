import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from 'nostr-tools/utils';
import { CLIPS, tagValue, type NostrEvent } from '../../shared/protocol.ts';
import { ADULT_TAG } from '../../shared/safety.ts';
import type { SignFn } from './net.ts';
import { cleanVideo } from './video.ts';

export type FileServer = { url: string; max: number };
export type Attachment = { url: string; type: string; hash: string; width: number; height: number; alt: string; spares: string[]; covers?: string[]; seconds?: number };
export type Ready = { file: Blob; type: string; width: number; height: number; preview: string; seconds?: number; mayTellPlace?: boolean };

const MAX_SIDE = 2048;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
export const isVideo = (a: { type: string; url?: string }) => a.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(a.url ?? '');

/** Channels can't be labelled as sensitive, so this goes by their name and description. */
export const soundsAdult = (text: string) => /(^|[^\p{L}])(nsfw|porn\p{L}*|hentai|xxx|onlyfans|nudes?)(?!\p{L})/iu.test(text);
/** The reason a post is marked as sensitive, or null if it isn't. Many people use a hashtag instead of the proper label. */
export function warningOf(e: NostrEvent): string | null {
  for (const t of e.tags) {
    if (t[0] === 'content-warning') return t[1] ?? '';
    if (t[0] === 'l' && t[2] === 'content-warning') return t[1] ?? '';
    if (t[0] === 't' && ADULT_TAG.test(t[1] ?? '')) return `Tagged #${t[1].slice(0, 30)}`;
  }
  return null;
}
/** Some programs publish data as if it were a post. It means nothing to a person reading it. */
export function isData(e: NostrEvent) {
  if (e.kind !== 1) return false;
  const text = e.content.trim();
  // Encrypted text: long, without a single space, and mixing capitals, small letters and numbers.
  if (text.length >= 60 && /^[A-Za-z0-9+/_=-]+(\?iv=[A-Za-z0-9+/=]+)?$/.test(text) && /[A-Z]/.test(text) && /[a-z]/.test(text) && /\d/.test(text)) return true;
  if (!/^[[{]/.test(text)) return false;
  try { return typeof JSON.parse(e.content) === 'object'; } catch { return false; }
}

/** Photos are redrawn before upload, and hidden details are erased from videos, such as where they were taken. */
export async function prepare(file: File): Promise<Ready> {
  const cleaned = file.type.startsWith('video/') ? await cleanVideo(file) : null;
  const preview = URL.createObjectURL(cleaned?.file ?? file);
  try {
    if (file.type.startsWith('video/')) {
      const v = document.createElement('video');
      v.preload = 'metadata';
      await new Promise<void>((ok, no) => { v.onloadedmetadata = () => ok(); v.onerror = () => no(new Error('This browser can’t open that video. Try an MP4.')); v.src = preview; });
      return { file: cleaned!.file, type: file.type, width: v.videoWidth, height: v.videoHeight, preview, seconds: Number.isFinite(v.duration) ? v.duration : 0, mayTellPlace: !cleaned!.sure };
    }
    if (!file.type.startsWith('image/')) throw new Error('Only photos and videos can be added.');
    const picture = await createImageBitmap(file).catch(() => { throw new Error('This browser can’t open that photo. Try a JPEG or PNG.'); });
    if (file.type === 'image/gif') return { file, type: file.type, width: picture.width, height: picture.height, preview };
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const clean = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
    if (!clean) throw new Error('That photo couldn’t be prepared.');
    return { file: clean, type: 'image/jpeg', width: canvas.width, height: canvas.height, preview };
  } catch (error) { URL.revokeObjectURL(preview); throw error; }
}

async function fingerprint(data: ArrayBuffer) {
  if (globalThis.crypto?.subtle) return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
  return bytesToHex(sha256(new Uint8Array(data)));
}

/** A short-lived note, signed by this person, that lets a host accept or erase one file. */
async function permission(action: 'upload' | 'delete', hash: string, hosts: string[], sign: SignFn) {
  const t = Math.floor(Date.now() / 1000);
  const slip = await sign({ kind: 24242, content: action === 'upload' ? 'Upload a file' : 'Delete a file', created_at: t, tags: [['t', action], ['x', hash], ['expiration', String(t + 600)], ...[...new Set(hosts.map((h) => new URL(h).hostname))].map((h) => ['server', h])] });
  // Some hosts want ordinary base64 and some want the kind made for web addresses. Plain text whose length is a multiple of three comes out the same in both.
  const text = JSON.stringify(slip);
  return 'Nostr ' + btoa(text.padEnd(Math.ceil(text.length / 3) * 3));
}

/** Puts copies on several file servers at once, trying the next one if any refuse. Succeeds if at least one accepts it. */
export async function upload(ready: Ready, alt: string, servers: FileServer[], sign: SignFn, copies = servers.length): Promise<Attachment> {
  const fits = servers.filter((s) => ready.file.size <= s.max);
  if (!servers.length) throw new Error('None of your servers accept photos and video right now. See Photos and video on the Servers page.');
  if (!fits.length) throw new Error(`That file is too big. The limit is ${Math.floor(Math.max(...servers.map((s) => s.max)) / 1048576)} MB.`);
  const data = await ready.file.arrayBuffer();
  const hash = await fingerprint(data);
  const Authorization = await permission('upload', hash, fits.map((s) => s.url), sign);
  const kept: string[] = [];
  let next = 0, refusal = '';
  const placeOne = async () => {
    while (next < fits.length) {
      const i = next++, s = fits[i];
      try {
        const r = await fetch(`${s.url}/upload`, { method: 'PUT', body: ready.file, headers: { Authorization, 'Content-Type': ready.type, 'X-SHA-256': hash }, signal: AbortSignal.timeout(120000) });
        if (!r.ok) throw new Error(r.headers.get('X-Reason') || 'A server refused the file.');
        // Some hosts shrink or convert files. That copy would fail the fingerprint check, so it doesn't count.
        const stored = (await r.json().catch(() => null))?.sha256;
        if (stored && stored !== hash) throw new Error('A server changed the file.');
        kept[i] = `${s.url}/${hash}.${EXT[ready.type] ?? 'bin'}`;
        return;
      } catch (error) { refusal ||= error instanceof TypeError || (error as Error).name === 'TimeoutError' ? 'The upload didn’t get through. Try again.' : (error as Error).message; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(copies, fits.length) }, placeOne));
  const urls = kept.filter(Boolean);
  if (!urls.length) throw new Error(refusal || 'No server accepted the file.');
  return { url: urls[0], type: ready.type, hash, width: ready.width, height: ready.height, alt, spares: urls.slice(1) };
}

/** Asks every host named in a post to erase its files. Resolves to how many copies were erased, out of how many. */
export async function erase(files: Attachment[], sign: SignFn): Promise<{ copies: number; erased: number }> {
  const places = new Map<string, Set<string>>();
  for (const url of files.flatMap((a) => [a.url, ...a.spares, ...(a.covers ?? [])])) {
    const hash = /\/([0-9a-f]{64})(?:\.\w+)?$/.exec(url.split(/[?#]/)[0])?.[1];
    if (hash && isLink(url)) places.set(hash, (places.get(hash) ?? new Set()).add(new URL(url).origin));
  }
  const results = await Promise.all([...places].map(async ([hash, hosts]) => {
    const Authorization = await permission('delete', hash, [...hosts], sign);
    return Promise.all([...hosts].map((h) => fetch(`${h}/${hash}`, { method: 'DELETE', headers: { Authorization }, signal: AbortSignal.timeout(15000) }).then((r) => r.ok || r.status === 404, () => false)));
  }));
  return { copies: results.flat().length, erased: results.flat().filter(Boolean).length };
}

export const toTag = (a: Attachment) => ['imeta', `url ${a.url}`, `m ${a.type}`, `x ${a.hash}`, `dim ${a.width}x${a.height}`, ...(a.alt ? [`alt ${a.alt.replace(/\s+/g, ' ')}`] : []), ...a.spares.map((s) => `fallback ${s}`), ...(a.covers ?? []).map((c) => `image ${c}`), ...(a.seconds ? [`duration ${a.seconds.toFixed(2)}`] : [])];

const MEDIA_LINK = /https?:\/\/[^\s<>"]+\.(?:jpe?g|png|gif|webp|avif|mp4|webm|mov|m4v)(?:\?[^\s<>"]*)?/gi;
const isLink = (u: string) => /^https?:\/\//i.test(u);

export function attachmentsOf(e: NostrEvent): Attachment[] {
  const found = new Map<string, Attachment>();
  for (const tag of e.tags) {
    if (tag[0] !== 'imeta') continue;
    const all = tag.slice(1).map((v) => [v.slice(0, v.indexOf(' ')), v.slice(v.indexOf(' ') + 1)]);
    const get = (k: string) => all.find((p) => p[0] === k)?.[1] ?? '';
    const [w, h] = get('dim').split('x').map(Number);
    const hash = get('x').toLowerCase();
    if (isLink(get('url'))) found.set(get('url'), { url: get('url'), type: get('m'), hash: /^[0-9a-f]{64}$/.test(hash) ? hash : '', width: w || 0, height: h || 0, alt: get('alt'), spares: all.filter((p) => p[0] === 'fallback' && isLink(p[1])).map((p) => p[1]).slice(0, 8), covers: all.filter((p) => p[0] === 'image' && isLink(p[1])).map((p) => p[1]).slice(0, 4), seconds: Number(get('duration')) || 0 });
  }
  if (CLIPS.includes(e.kind)) {
    // One video can be offered in several sizes and formats. Pick the first that plays everywhere.
    const videos = [...found.values()].filter(isVideo);
    return (videos.filter((v) => v.type !== 'video/quicktime').concat(videos)).slice(0, 1).map((v) => ({ ...v, seconds: v.seconds || Number(tagValue(e, 'duration')) || 0 }));
  }
  for (const url of e.content.match(MEDIA_LINK) ?? []) if (!found.has(url)) found.set(url, { url, type: '', hash: '', width: 0, height: 0, alt: '', spares: [] });
  return [...found.values()].slice(0, 12);
}

/** Every address that might hold a file, including servers that weren't mentioned but may have a copy. */
export function placesFor(a: Attachment, servers: FileServer[]): string[] {
  const ext = /\.[a-z0-9]{2,5}$/i.exec(a.url.split('?')[0])?.[0] ?? '';
  return [...new Set([a.url, ...a.spares, ...(a.hash ? servers.map((s) => `${s.url}/${a.hash}${ext}`) : [])])];
}

const checked = new Map<string, Promise<string>>();
const halts = new Map<string, AbortController>();
export const ALTERED = 'This file was changed after it was posted, so it isn’t shown.';
const STREAM_OVER = 40 * 1024 * 1024;
/** What's being downloaded and checked right now. */
const coming = new Map<string, { place: string; got: number; total: number; since: number }>();
/** Addresses that turned out to have a different file from the one that was posted. */
export const alteredAt = new Set<string>();
async function receive(r: Response, hash: string): Promise<ArrayBuffer> {
  const total = Number(r.headers.get('Content-Length')) || 0, so = coming.get(hash);
  if (!r.body || !total || !so) return r.arrayBuffer();
  Object.assign(so, { got: 0, total, since: performance.now() });
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (const reader = r.body.getReader(); ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value as Uint8Array<ArrayBuffer>); so.got += value.length; }
  return new Blob(parts).arrayBuffer();
}
/** How a download is going: which address is being tried, and about how many more seconds it needs. Infinity if nothing has arrived. */
export function downloading(hash: string): { place: string; left: number } {
  const c = coming.get(hash);
  return { place: c?.place ?? '', left: c?.got ? (c.total - c.got) / (c.got / Math.max(1, performance.now() - c.since)) / 1000 : Infinity };
}
/** Frees the memory held by a video that's no longer on screen, and stops downloading it. */
export function dropFile(hash: string) { halts.get(hash)?.abort(); checked.get(hash)?.then((url) => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }, () => {}); checked.delete(hash); }
/** Downloads a photo or clip and compares its fingerprint, moving on to the next server if it's missing or was altered. */
export function loadPhoto(a: Attachment, servers: FileServer[]): Promise<string> {
  if (!a.hash) return Promise.resolve(a.url);
  let job = checked.get(a.hash);
  if (!job) {
    const halt = new AbortController();
    halts.set(a.hash, halt);
    job = (async () => {
      let altered = false;
      let unreadable = '';
      for (const place of placesFor(a, servers)) {
        coming.set(a.hash, { place, got: 0, total: 0, since: performance.now() });
        // A host gets a few seconds to answer, and longer to send the file.
        const slow = new AbortController();
        let limit = setTimeout(() => slow.abort(), 8000);
        try {
          const r = await fetch(place, { signal: AbortSignal.any([halt.signal, slow.signal]), credentials: 'omit', referrerPolicy: 'no-referrer' });
          clearTimeout(limit);
          limit = setTimeout(() => slow.abort(), isVideo(a) ? 60000 : 15000);
          if (!r.ok) continue;
          if (Number(r.headers.get('Content-Length')) > STREAM_OVER) { r.body?.cancel(); return place; }
          const data = await receive(r, a.hash);
          if (await fingerprint(data) !== a.hash) { altered = true; alteredAt.add(place); continue; }
          return URL.createObjectURL(new Blob([data], { type: r.headers.get('Content-Type') ?? a.type }));
        } catch { if (halt.signal.aborted) throw new Error('No longer needed.'); unreadable ||= place; } finally { clearTimeout(limit); }
      }
      if (altered) throw new Error(ALTERED);
      if (unreadable) return unreadable; // some hosts forbid checking, so let the browser try to show it
      throw new Error('No server has this file right now.');
    })();
    checked.set(a.hash, job);
    const mine = job;
    job.catch(() => {}).then(() => { if (halts.get(a.hash) === halt) { coming.delete(a.hash); halts.delete(a.hash); } });
    job.catch(() => { if (checked.get(a.hash) === mine) checked.delete(a.hash); });
  }
  return job;
}
