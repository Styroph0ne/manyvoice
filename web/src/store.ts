import { verifyEvent } from 'nostr-tools/pure';
import { addressOf, CLIPS, COMMENT, isAddressable, isHex64, isReplaceable, isWellFormed, REPOSTS, tagValue, type NostrEvent } from '../../shared/protocol.ts';

export type Profile = { name: string; about: string; picture: string; bot?: boolean };

/** Everything the app has seen, kept in memory and in this browser so the app opens even with no connection. */
export class Store {
  posts = new Map<string, NostrEvent>();
  private latest = new Map<string, NostrEvent>();
  private replies = new Map<string, Set<string>>();
  private likes = new Map<string, Map<string, string>>();
  private reposts = new Map<string, Map<string, string>>();
  private profiles = new Map<string, Profile>();
  private deleted = new Map<string, string>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  version = 0;
  onAdd: (e: NostrEvent) => void = () => {};
  /** Like onAdd, but also called for what was saved on this device earlier. */
  onSee: (e: NostrEvent) => void = () => {};

  listen = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  /** Tells the screen something changed, at most about 12 times a second. */
  touch = () => {
    this.timer ??= setTimeout(() => { this.timer = null; this.version++; this.listeners.forEach((fn) => fn()); }, 80);
  };

  add(e: NostrEvent): boolean {
    if (this.posts.has(e.id) || this.deleted.get(e.id) === e.pubkey) return false;
    if (isReplaceable(e.kind) || isAddressable(e.kind)) {
      const key = `${e.kind}:${e.pubkey}:${isAddressable(e.kind) ? tagValue(e, 'd') ?? '' : ''}`;
      const old = this.latest.get(key);
      if (old && (old.created_at > e.created_at || (old.created_at === e.created_at && old.id < e.id))) return false;
      if (old) this.posts.delete(old.id);
      this.latest.set(key, e);
      if (e.kind === 0) this.profiles.delete(e.pubkey);
    }
    this.posts.set(e.id, e);
    if (e.kind === 1 || e.kind === COMMENT) { for (const to of [replyingTo(e), e.kind === COMMENT ? tagValue(e, 'a') : null]) if (to) this.group(this.replies, to).add(e.id); }
    if (e.kind === 7 && e.content !== '-') this.tally(this.likes, e);
    if (REPOSTS.includes(e.kind)) {
      this.tally(this.reposts, e);
      try { const inner = JSON.parse(e.content); if ([1, 20, ...CLIPS].includes(inner?.kind) && isWellFormed(inner) && verifyEvent(inner)) this.add(JSON.parse(e.content)); } catch { /* fetched separately */ }
    }
    if (e.kind === 5) for (const [name, id] of e.tags) {
      if (name === 'e') this.remove(id, e.pubkey);
      if (name === 'a') { const old = this.latest.get(id); if (old && old.created_at <= e.created_at) this.remove(old.id, e.pubkey); }
    }
    this.onSee(e);
    this.onAdd(e);
    this.touch();
    return true;
  }

  private group(map: Map<string, Set<string>>, key: string) { let s = map.get(key); if (!s) map.set(key, (s = new Set())); return s; }
  private tally(map: Map<string, Map<string, string>>, e: NostrEvent) {
    for (const name of ['e', 'a']) {
      const target = e.tags.findLast((t) => t[0] === name)?.[1];
      if (!target) continue;
      if (!map.has(target)) map.set(target, new Map());
      map.get(target)!.set(e.pubkey, e.id);
    }
  }

  private remove(id: string, by: string) {
    const e = this.posts.get(id);
    if (e && e.pubkey !== by) return;
    this.deleted.set(id, by);
    if (!e) return;
    this.posts.delete(id);
    for (const map of [this.likes, this.reposts]) for (const people of map.values()) if (people.get(by) === id) people.delete(by);
    const to = replyingTo(e);
    if (to) this.replies.get(to)?.delete(id);
    const place = addressOf(e);
    if (place) this.latest.delete(place);
  }

  current(kind: number, person: string, d = '') { return this.latest.get(`${kind}:${person}:${d}`); }
  /** Replies and likes can point at one version of an editable post, or at its lasting name. */
  private names(id: string) { const e = this.posts.get(id), place = e && addressOf(e); return place ? [place, id] : [id]; }
  private people(map: Map<string, Map<string, string>>, id: string) { const all = this.names(id).flatMap((n) => map.get(n) ?? []); return all.length === 1 ? all[0] : new Map(all.flatMap((m) => [...m])); }
  repliesTo(id: string) { return [...new Set(this.names(id).flatMap((n) => [...(this.replies.get(n) ?? [])]))].flatMap((r) => this.posts.get(r) ?? []); }
  likesOf(id: string) { return this.people(this.likes, id); }
  repostsOf(id: string) { return this.people(this.reposts, id); }

  profile(person: string): Profile | null {
    const known = this.profiles.get(person);
    if (known) return known;
    const e = this.current(0, person);
    if (!e) return null;
    let raw: any = {};
    try { raw = JSON.parse(e.content) ?? {}; } catch { /* treated as empty */ }
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const profile = { name: text(raw.display_name, 60) || text(raw.name, 60), about: text(raw.about, 1000), picture: /^https?:/.test(raw.picture) ? text(raw.picture, 2000) : '', bot: raw.bot === true };
    this.profiles.set(person, profile);
    return profile;
  }

  /** Newest first. */
  list(test: (e: NostrEvent) => boolean) {
    const now = Date.now() / 1000;
    const current = (e: NostrEvent) => { const ends = e.tags.length ? tagValue(e, 'expiration') : undefined; return e.created_at < now + 600 && !(Number(ends) < now); };
    return [...this.posts.values()].filter((e) => test(e) && current(e)).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
  }

  clear() {
    for (const m of [this.posts, this.latest, this.replies, this.likes, this.reposts, this.profiles, this.deleted]) m.clear();
    this.touch();
  }
}

/** The posts this one points at. Anyone can write anything here, so made-up references are ignored. */
const refsOf = (e: NostrEvent) => e.tags.filter((t) => t[0] === 'e' && isHex64(t[1]) && t[3] !== 'mention');
/** The post this one answers, following the marked and older unmarked styles (NIP-10) and comments (NIP-22). */
export function replyingTo(e: NostrEvent): string | null {
  const refs = refsOf(e);
  return (refs.find((t) => t[3] === 'reply') ?? refs.find((t) => t[3] === 'root') ?? refs.at(-1))?.[1] ?? null;
}
export function threadStart(e: NostrEvent): string {
  if (e.kind === COMMENT) { const top = tagValue(e, 'E'); if (isHex64(top)) return top; }
  const refs = refsOf(e);
  return (refs.find((t) => t[3] === 'root') ?? refs[0])?.[1] ?? e.id;
}

/** What a comment is attached to (NIP-22). */
export function commentTags(to: NostrEvent): string[][] {
  const place = addressOf(to);
  // Capital letters name what the whole conversation is about, so an answer to a comment repeats that comment's.
  const inherited = to.kind === COMMENT ? to.tags.filter((t) => ['A', 'E', 'I', 'K', 'P'].includes(t[0]) && t[1]) : [];
  const top = inherited.some((t) => 'AEI'.includes(t[0])) ? inherited : [...(place ? [['A', place, '', to.pubkey]] : []), ['E', to.id, '', to.pubkey], ['K', String(to.kind)], ['P', to.pubkey]];
  return [...top, ...(place ? [['a', place, '', to.pubkey]] : []), ['e', to.id, '', to.pubkey], ['k', String(to.kind)], ['p', to.pubkey]];
}

// A small on-device cache

const KEEP = 4000;
const KINDS = new Set([0, 1, 3, 5, 6, 7, 16, 20, ...CLIPS, COMMENT, 40, 42, 10000, 10002, 10003, 10005, 10050]);
export class Cache {
  private db: Promise<IDBDatabase | null>;
  private queue: NostrEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.db = new Promise((done) => {
      try {
        const open = indexedDB.open('manyvoice', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('posts', { keyPath: 'id' }).createIndex('time', 'created_at');
        open.onsuccess = () => done(open.result);
        open.onerror = open.onblocked = () => done(null);
      } catch { done(null); }
    });
  }

  save(e: NostrEvent) {
    if (!KINDS.has(e.kind)) return;
    this.queue.push(e);
    this.timer ??= setTimeout(async () => {
      this.timer = null;
      const batch = this.queue.splice(0);
      const posts = (await this.db)?.transaction('posts', 'readwrite').objectStore('posts');
      for (const { id, pubkey, created_at, kind, tags, content, sig } of batch) posts?.put({ id, pubkey, created_at, kind, tags, content, sig });
    }, 1500);
  }

  async load(): Promise<NostrEvent[]> {
    const db = await this.db;
    if (!db) return [];
    const all = await new Promise<NostrEvent[]>((done) => {
      const r = db.transaction('posts').objectStore('posts').index('time').getAll();
      r.onsuccess = () => done(r.result);
      r.onerror = () => done([]);
    });
    const old = all.filter((e) => [1, 6, 7, 16, 20, ...CLIPS, 42, COMMENT].includes(e.kind)).slice(0, Math.max(0, all.length - KEEP));
    const posts = db.transaction('posts', 'readwrite').objectStore('posts');
    for (const e of old) posts.delete(e.id);
    return all;
  }

  async clear() {
    clearTimeout(this.timer ?? undefined);
    this.timer = null;
    this.queue = [];
    const db = await this.db;
    if (db) await new Promise((done) => { const t = db.transaction('posts', 'readwrite'); t.objectStore('posts').clear(); t.oncomplete = t.onerror = done; });
  }
}
