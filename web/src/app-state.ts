import { useSyncExternalStore } from 'react';
import { addressOf, CLIPS, COMMENT, PRIVATE_MESSAGE, type Filter, type NostrEvent } from '../../shared/protocol.ts';
import { isUnsafe } from '../../shared/safety.ts';
import { fromExtension, fromSecret, keep, reopen, unlock, type Account, type Saved } from './account.ts';
import { attachmentsOf, erase, upload, type Attachment, type FileServer, type Ready } from './media.ts';
import { Net, type Delivery } from './net.ts';
import { unwrap, wrap, write, type Letter } from './private.ts';
import type { Mix } from './rank.ts';
import { Cache, Store } from './store.ts';

export const net = new Net();
export const store = new Store();
const cache = new Cache();
const now = () => Math.floor(Date.now() / 1000);

// Settings kept on this device

export type Prefs = { photos: 'known' | 'all' | 'tap'; hideSensitive: boolean; mix: Mix; learning: boolean; clips: 'ask' | 'all'; look: 'light' | 'dark'; hosts: string[]; hideSpam: boolean; hideBots: boolean; trusted: string[] };
export const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(`mv.${key}`) ?? '') ?? fallback; } catch { return fallback; } };
export const save = (key: string, value: unknown) => { try { value === null ? localStorage.removeItem(`mv.${key}`) : localStorage.setItem(`mv.${key}`, JSON.stringify(value)); } catch { /* private window */ } };

const MB = 1024 * 1024;
/** Public servers run by different people, for when the app is opened from a plain website that isn't a server itself. */
export const STARTERS = ['wss://relay.nostr.net', 'wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://relay.snort.social', 'wss://offchain.pub'];
/** Public hosts that take photos and video without an account. Each was tested with a new key: files come back unchanged and can be deleted. */
export const FREE_HOSTS: FileServer[] = [
  { url: 'https://blossom.band', max: 20 * MB }, { url: 'https://blossom.ditto.pub', max: 100 * MB }, { url: 'https://blossom.primal.net', max: 100 * MB },
  { url: 'https://blossom.dreamith.to', max: 100 * MB }, { url: 'https://cdn.nostrcheck.me', max: 100 * MB },
];
const COPIES = 3;

export const app = {
  me: null as Account | null,
  /** Set when the account on this device needs its password. */
  locked: read<Saved | null>('account', null),
  /** True for accounts made here, which can't have lists elsewhere that we might overwrite. */
  fresh: read('fresh', false),
  prefs: { photos: 'known', hideSensitive: true, mix: 'balanced', learning: true, clips: 'ask', look: 'light', hosts: FREE_HOSTS.map((h) => h.url), hideSpam: true, hideBots: true, trusted: [], ...read<Partial<Prefs>>('prefs', {}) } as Prefs,
  servers: read<string[]>('servers', []),
  serverInfo: new Map<string, { name: string; files: FileServer | null }>(),
  /** True while someone who just joined is still being shown around. */
  steps: read('steps', false),
  letters: new Map<string, Letter>(),
  readUpTo: read<Record<string, number>>('read', {}),
  seenActivity: read('activity', 0),
  notice: '',
};

/** Re-draws a component whenever anything the app knows changes. */
export const useApp = () => useSyncExternalStore(store.listen, store.getVersion);
export function setPrefs(p: Partial<Prefs>) { Object.assign(app.prefs, p); save('prefs', app.prefs); store.touch(); }

let noticeTimer: ReturnType<typeof setTimeout>;
export function notify(text: string) {
  app.notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { app.notice = ''; store.touch(); }, 5000);
  store.touch();
}
/** Runs something that might fail and says so plainly if it does. */
export async function attempt(work: () => Promise<unknown>) {
  try { await work(); return true; } catch (error) { notify(error instanceof Error ? error.message : 'Something went wrong. Try again.'); return false; }
}

// Servers

const isLocal = (host: string) => /^(localhost|127\.|10\.|192\.168\.|\[::1\])/.test(host);
export function cleanServer(text: string): string {
  let t = text.trim().replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  if (!/^wss?:\/\//i.test(t)) t = `wss://${t}`;
  let u: URL;
  try { u = new URL(t); } catch { throw new Error('That doesn’t look like a server address. It should look like voice.example.org.'); }
  const local = isLocal(u.host);
  if (!u.hostname.includes('.') && !local) throw new Error('That doesn’t look like a server address. It should look like voice.example.org.');
  if (u.protocol === 'ws:' && !local && !u.hostname.endsWith('.onion')) u.protocol = 'wss:';
  return (u.origin === 'null' ? `${u.protocol}//${u.host}` : u.origin) + u.pathname.replace(/\/$/, '');
}
const webAddress = (url: string) => url.replace(/^ws/, 'http');

export async function useServers(urls: string[], publish = true) {
  app.servers = [...new Set(urls)];
  save('servers', app.servers);
  net.use(app.servers);
  app.servers.forEach(learnAbout);
  if (publish && app.me) await announceServers();
}
const tries = new Map<string, number>();
async function learnAbout(url: string) {
  if (app.serverInfo.has(url) || (tries.get(url) ?? 0) >= 3) return; // most servers aren't ours and will never answer this
  if (net.links.get(url)?.state === 'on') tries.set(url, (tries.get(url) ?? 0) + 1);
  try {
    const r = await fetch(`${webAddress(url)}/manyvoice.json`, { signal: AbortSignal.timeout(8000), credentials: 'omit' });
    const info = r.ok && r.headers.get('Content-Type')?.includes('json') ? await r.json() : null;
    app.serverInfo.set(url, { name: String(info?.name ?? '').slice(0, 60), files: info?.files ? { url: webAddress(url), max: Number(info.maxFileBytes) || 0 } : null });
    store.touch();
  } catch { /* tried again when it's reachable */ }
}
export const fileServers = () => app.servers.flatMap((u) => { const f = app.serverInfo.get(u)?.files; return f ? [f] : []; });
export const freeHosts = () => app.prefs.hosts.map((url) => FREE_HOSTS.find((h) => h.url === url) ?? { url, max: 100 * MB });
export const cleanHost = (text: string) => webAddress(cleanServer(text));
/** Your own servers keep your files. Outside hosts are only used when none of yours do, and never on a practice network. */
export function whereFilesGo(): { how: 'own' | 'free' | 'practice'; servers: FileServer[]; copies: number } {
  const own = fileServers();
  if (own.length) return { how: 'own', servers: own, copies: own.length };
  if (app.servers.some((u) => isLocal(new URL(u).host))) return { how: 'practice', servers: [], copies: 0 };
  return { how: 'free', servers: freeHosts(), copies: COPIES };
}
export function addFile(ready: Ready, alt = ''): Promise<Attachment> {
  const { servers, copies } = whereFilesGo();
  return upload(ready, alt, servers, app.me!.sign, copies);
}
const PRIVATE_SERVERS = 3;

/** Tells others where to find this person's posts and where to leave private messages. */
async function announceServers() {
  await publish(10002, '', app.servers.map((u) => ['r', u]));
  await publish(10050, '', app.servers.slice(0, PRIVATE_SERVERS).map((u) => ['relay', u]));
}

/** Servers that people you follow use and you don't, most common first. */
export function suggestedServers(): { url: string; people: number }[] {
  const count = new Map<string, number>();
  for (const p of follows()) for (const u of new Set(store.current(10002, p)?.tags.filter((t) => t[0] === 'r' && t[2] !== 'read').map((t) => t[1]))) {
    try { const url = cleanServer(u); if (!app.servers.includes(url)) count.set(url, (count.get(url) ?? 0) + 1); } catch { /* skip broken addresses */ }
  }
  return [...count].map(([url, people]) => ({ url, people })).sort((a, b) => b.people - a.people).slice(0, 6);
}

// Posting

export async function publish(kind: number, content: string, tags: string[][] = []): Promise<NostrEvent> {
  if (!app.me) throw new Error('Create an account first.');
  const e = await app.me.sign({ kind, content, tags, created_at: Math.max(now(), (store.current(kind, app.me.id)?.created_at ?? 0) + 1) });
  const results = await net.publish(e);
  if (!results.some((r) => r.ok)) {
    const refused = results.find((r) => /^(blocked|invalid|restricted)/.test(r.why));
    if (refused) throw new Error(`Your servers refused this: ${refused.why.replace(/^\w+: /, '')}.`);
    net.accept(e, 'this device');
    store.add(e);
    notify('You’re offline. This is saved here and will be sent when a server is reachable.');
    return e;
  }
  store.add(e);
  return e;
}

/** Deletes a post, and the photos and video in it unless another of your posts uses them. */
export async function deletePost(e: NostrEvent) {
  const place = addressOf(e);
  await publish(5, '', [['e', e.id], ...(place ? [['a', place]] : []), ['k', String(e.kind)]]);
  const others = JSON.stringify(store.list((x) => x.pubkey === e.pubkey && x.id !== e.id));
  const { copies, erased } = await erase(attachmentsOf(e).filter((a) => a.hash && !others.includes(a.hash)), app.me!.sign);
  notify(erased < copies ? `Deleted from your servers. ${copies - erased} of ${copies} copies of its photos or video may still be there.` : 'Deleted from your servers.');
}

/** Copies all of this person's posts to every server, for example after adding a new one. */
export async function copyEverything() {
  const mine = store.list((e) => e.pubkey === app.me?.id).reverse();
  let copied = 0;
  for (const e of mine) {
    const missing = net.on.filter((l) => !net.seenOn.get(e.id)?.has(l.url));
    const sent = await Promise.all(missing.map((l) => l.publish(e)));
    for (const r of sent) if (r.ok) net.accept(e, r.url);
    if (sent.some((r) => r.ok)) copied++;
  }
  store.touch();
  return { posts: mine.length, copied };
}

// Lists: who you follow, who you've muted, what you've saved

export const follows = () => (app.me ? store.current(3, app.me.id)?.tags.filter((t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1])).map((t) => t[1]) ?? [] : []);
export const LIST = { muted: 10000, saved: 10003, channels: 10005 } as const;
const opened = new Map<string, string[][]>();

/** These lists are encrypted, so servers and other people can't read them. */
export function list(kind: number): string[][] {
  const e = app.me && store.current(kind, app.me.id);
  if (!e) return [];
  const done = opened.get(e.id);
  if (!done) {
    opened.set(e.id, e.tags);
    if (e.content) app.me!.open(app.me!.id, e.content).then((t) => { opened.set(e.id, [...e.tags, ...JSON.parse(t)]); store.touch(); }, () => {});
  }
  return done ?? e.tags;
}
export const inList = (kind: number, name: string, value: string) => list(kind).some((t) => t[0] === name && t[1] === value);

/** Fetches the newest version first, so a list made in another app isn't overwritten. */
async function newest(kind: number): Promise<NostrEvent | undefined> {
  const me = app.me!.id;
  const { answered } = await net.query([{ kinds: [kind], authors: [me], limit: 1 }], (e) => { store.add(e); });
  const e = store.current(kind, me);
  if (!answered && !app.fresh) throw new Error('None of your servers are reachable, so this can’t be changed safely right now.');
  if (!e && !app.fresh && kind !== LIST.saved && kind !== LIST.channels
    && !confirm('We couldn’t find this list on your servers. If you’ve used this account in another app, continuing could replace the list you have there. Continue?')) throw new Error('Nothing was changed.');
  return e;
}
/** Changes to a list wait for each other. Otherwise two quick ones both start from the same old list, and the first is lost. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> { const next = turn.then(work, work); turn = next.catch(() => {}); return next; }

export const setFollow = (person: string, on: boolean) => inTurn(async () => {
  const old = await newest(3);
  const others = (old?.tags ?? []).filter((t) => !(t[0] === 'p' && t[1] === person));
  await publish(3, old?.content ?? '', on ? [...others, ['p', person]] : others);
  follow();
});
export const setInList = (kind: number, name: string, value: string, on: boolean) => inTurn(async () => {
  const e = await newest(kind);
  const hidden: string[][] = e?.content ? JSON.parse(await app.me!.open(app.me!.id, e.content)) : [];
  const drop = (t: string[][]) => t.filter((x) => !(x[0] === name && x[1] === value));
  const next = on ? [...drop(hidden), [name, value]] : drop(hidden);
  await publish(kind, await app.me!.seal(app.me!.id, JSON.stringify(next)), drop(e?.tags ?? []));
});
export async function setProfile(change: { name: string; about: string; picture: string }) {
  let old: Record<string, unknown> = {};
  try { old = JSON.parse((await newest(0))?.content ?? '{}'); } catch { /* start again */ }
  await publish(0, JSON.stringify({ ...old, name: change.name, display_name: change.name, about: change.about, picture: change.picture }));
}

/** Your own filters, which only change what you see, and the one rule everyone shares: nothing that puts children at risk. */
export function isHidden(e: NostrEvent): boolean {
  if (isUnsafe(e)) return true;
  if (e.pubkey === app.me?.id) return false;
  const text = e.content.toLowerCase();
  return list(LIST.muted).some(([k, v]) => (k === 'p' && v === e.pubkey) || (k === 'word' && v && text.includes(v.toLowerCase())));
}

// Asking servers only for what's on screen, in small batches

const asked = { people: new Set<string>(), posts: new Set<string>() };
const wanted = { people: new Set<string>(), posts: new Set<string>() };
let askTimer: ReturnType<typeof setTimeout> | null = null;
function askSoon() {
  askTimer ??= setTimeout(() => {
    askTimer = null;
    const people = [...wanted.people], posts = [...wanted.posts];
    wanted.people.clear(); wanted.posts.clear();
    const filters: Filter[] = [];
    if (people.length) filters.push({ kinds: [0], authors: people.slice(0, 500) });
    if (posts.length) filters.push({ ids: posts.slice(0, 500) });
    if (filters.length) net.query(filters, (e) => { store.add(e); }).then(() => { for (const p of people) if (!store.current(0, p)) asked.people.delete(p); });
  }, 120);
}
export function needPerson(id: string) { if (!asked.people.has(id)) { asked.people.add(id); wanted.people.add(id); askSoon(); } }
export function needPost(id: string) { if (!asked.posts.has(id) && !store.posts.has(id)) { asked.posts.add(id); wanted.posts.add(id); askSoon(); } }

/** Asks for replies, reposts and likes. Editable posts are also asked about by their lasting name. */
export function aboutPosts(ids: string[]): Filter[] {
  const kinds = [1, 5, 6, 7, 16, COMMENT];
  const places = ids.flatMap((id) => { const e = store.posts.get(id); return (e && addressOf(e)) ?? []; });
  return [{ kinds, '#e': ids }, ...(places.length ? [{ kinds, '#a': places }] : [])];
}
let stopCounts = () => {};
let countsKey = '';
let countsTimer: ReturnType<typeof setTimeout>;
/** Keeps replies, reposts and likes up to date for the posts being shown. */
export function watchCounts(ids: string[]) {
  const key = ids.slice(0, 150).sort().join();
  if (key === countsKey) return;
  countsKey = key;
  clearTimeout(countsTimer);
  countsTimer = setTimeout(() => {
    stopCounts();
    stopCounts = ids.length ? net.subscribe(aboutPosts(ids.slice(0, 150)), (e) => { store.add(e); }) : () => {};
  }, 250);
}

let stopFollowing = () => {};
export function follow() {
  stopFollowing();
  if (!app.me) return;
  const people = [...follows(), app.me.id].slice(0, 1500);
  stopFollowing = net.subscribe([{ kinds: [1, 5, 6, 16, 20, ...CLIPS], authors: people, limit: 200 }, { kinds: [0, 3, 10002], authors: people }], (e) => { store.add(e); });
}

// Private messages

export function conversations() {
  const by = new Map<string, Letter[]>();
  for (const l of app.letters.values()) by.set(l.peer, [...(by.get(l.peer) ?? []), l]);
  return [...by].map(([peer, letters]) => {
    letters.sort((a, b) => a.at - b.at);
    const last = letters.at(-1)!;
    return { peer, letters, last, unread: letters.filter((l) => l.from !== app.me?.id && l.at > (app.readUpTo[peer] ?? 0)).length, known: peer === app.me?.id || follows().includes(peer) || letters.some((l) => l.from === app.me?.id) };
  }).filter((c) => !inList(LIST.muted, 'p', c.peer)).sort((a, b) => b.last.at - a.last.at);
}
export function markRead(peer: string) {
  const latest = Math.max(0, ...[...app.letters.values()].filter((l) => l.peer === peer).map((l) => l.at));
  if (latest > (app.readUpTo[peer] ?? 0)) { app.readUpTo[peer] = latest; save('read', app.readUpTo); store.touch(); }
}
export async function inboxOf(person: string): Promise<string[]> {
  await net.query([{ kinds: [10050], authors: [person], limit: 1 }], (e) => { store.add(e); });
  return [...new Set((store.current(10050, person)?.tags ?? []).filter((t) => t[0] === 'relay').flatMap((t) => { try { return [cleanServer(t[1])]; } catch { return []; } }))].slice(0, 4);
}
export async function sendLetter(to: string, text: string): Promise<Delivery[]> {
  const me = app.me!;
  const inbox = await inboxOf(to);
  if (!inbox.length) throw new Error('This person hasn’t set up private messages, or none of your servers know where to deliver them.');
  const letter = write(me.id, to, text);
  const results = await net.publishTo(inbox, await wrap(me, letter, to));
  if (!results.some((r) => r.ok)) throw new Error('None of their servers could be reached, so the message wasn’t sent. Try again in a moment.');
  if (to !== me.id) await net.publishTo(app.servers.slice(0, PRIVATE_SERVERS), await wrap(me, letter, me.id));
  app.letters.set(letter.id, { id: letter.id, from: me.id, peer: to, text, at: letter.created_at });
  store.touch();
  return results;
}

// Activity

export const activity = () => (app.me ? store.list((e) => [1, 6, 7, 16, COMMENT].includes(e.kind) && e.pubkey !== app.me!.id && e.tags.some((t) => t[0] === 'p' && t[1] === app.me!.id) && !isHidden(e)) : []);
export function seeActivity() { const t = activity()[0]?.created_at ?? 0; if (t > app.seenActivity) { app.seenActivity = t; save('activity', t); store.touch(); } }

// Starting up, signing in and out

let stopMine: (() => void)[] = [];
export function signedIn(me: Account) {
  app.me = me;
  app.locked = null;
  net.sign = me.sign;
  stopMine.forEach((stop) => stop());
  const mine = net.subscribe([{ kinds: [0, 3, 10000, 10002, 10003, 10005, 10050], authors: [me.id] }, { kinds: [1, 6, 7, 16, COMMENT], '#p': [me.id], limit: 100 }], (e) => { if (store.add(e) && e.kind === 3 && e.pubkey === me.id) follow(); });
  const letters = net.subscribe([{ kinds: [PRIVATE_MESSAGE], '#p': [me.id], limit: 500 }], async (e) => {
    const letter = await unwrap(me, e);
    if (letter && app.me === me && !app.letters.has(letter.id)) { app.letters.set(letter.id, letter); store.touch(); }
  }, { signIn: true });
  stopMine = [mine, letters];
  follow();
  store.touch();
}
export async function createAccount(secret: Uint8Array, name: string, password: string) {
  const saved = keep(secret, password);
  save('account', saved);
  app.fresh = true;
  save('fresh', true);
  app.steps = true;
  save('steps', true);
  signedIn(fromSecret(secret));
  await publish(0, JSON.stringify({ name, display_name: name }));
  await announceServers();
}
export function closeSteps() { app.steps = false; save('steps', null); store.touch(); }
export async function signInWith(secret: Uint8Array, password: string) {
  save('account', keep(secret, password));
  app.fresh = false;
  save('fresh', false);
  signedIn(fromSecret(secret));
  await adoptServers();
}
export async function signInWithExtension() {
  const me = await fromExtension();
  save('account', { how: 'extension', id: me.id });
  app.fresh = false;
  save('fresh', false);
  signedIn(me);
  await adoptServers();
}
/** Someone returning brings their own servers with them. */
async function adoptServers() {
  const me = app.me!.id;
  const { answered } = await net.query([{ kinds: [10002, 10050], authors: [me] }], (e) => { store.add(e); });
  const theirs = (store.current(10002, me)?.tags ?? []).filter((t) => t[0] === 'r').flatMap((t) => { try { return [cleanServer(t[1])]; } catch { return []; } });
  if (theirs.length) await useServers([...app.servers, ...theirs].slice(0, 8), false);
  else if (answered) await announceServers();
}
export function openWith(password: string) {
  if (app.locked?.how === 'locked') signedIn(unlock(app.locked, password));
}
export async function signOut() {
  stopMine.forEach((stop) => stop());
  stopFollowing();
  net.forgetPerson();
  app.me = app.locked = null;
  app.letters.clear();
  app.readUpTo = {};
  app.seenActivity = 0;
  app.fresh = app.steps = false;
  opened.clear();
  for (const key of ['account', 'fresh', 'steps', 'read', 'activity', 'owed', 'taste']) save(key, null);
  net.owed.clear();
  store.clear();
  await cache.clear();
  asked.people.clear(); asked.posts.clear();
}

/** Two helpers check signatures in the background. If the browser won't allow that, it's done the slow way. */
function startChecker() {
  try {
    const jobs = new Map<number, { yes: (good: boolean) => void; no: () => void }>();
    let n = 0;
    const helpers = [0, 1].map(() => new Worker(new URL('./verify.worker.ts', import.meta.url), { type: 'module' }));
    for (const h of helpers) {
      h.onmessage = (m) => { jobs.get(m.data.n)?.yes(m.data.good); jobs.delete(m.data.n); };
      h.onerror = () => { net.checker = null; for (const j of jobs.values()) j.no(); jobs.clear(); };
    }
    net.checker = (e) => new Promise((yes, no) => { jobs.set(++n, { yes, no }); helpers[n % 2].postMessage({ n, e }); });
  } catch { /* the slow way */ }
}

export async function start() {
  startChecker();
  net.onChange = store.touch;
  net.onOwed = () => save('owed', [...net.owed]);
  for (const [url, posts] of read<[string, NostrEvent[]][]>('owed', [])) net.owed.set(url, posts);
  let n = 0;
  for (const e of await cache.load()) {
    if (net.recall(e)) store.add(e);
    if (++n % 100 === 0) await new Promise((next) => setTimeout(next)); // lets the screen draw in between
  }
  store.onAdd = (e) => cache.save(e);

  if (!app.servers.length) {
    const home = import.meta.env.VITE_SERVER ?? cleanServer(location.origin);
    const info = await fetch(`${webAddress(home)}/manyvoice.json`).then((r) => r.json().catch(() => 'plain website'), () => null);
    app.servers = (info === 'plain website' ? STARTERS : [home, ...(Array.isArray(info?.servers) ? info.servers : [])]).flatMap((u) => { try { return [cleanServer(u)]; } catch { return []; } });
  }
  await useServers(app.servers, false);
  setInterval(() => app.servers.forEach((u) => { if (net.links.get(u)?.state === 'on') learnAbout(u); }), 15000);
  addEventListener('online', () => net.hurry());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) net.hurry(); });

  const saved = app.locked;
  if (saved?.how === 'open') signedIn(reopen(saved));
  else if (saved?.how === 'extension') { app.locked = null; setTimeout(() => fromExtension().then(signedIn, () => notify('Your signing extension isn’t available, so you’re looking around signed out.')), 300); }
  store.touch();
}
