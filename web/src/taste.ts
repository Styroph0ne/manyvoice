import { useRef, useEffect, useState } from 'react';
import { decrypt, encrypt } from 'nostr-tools/nip44';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import { CLIPS, isHex64, SHORT_CLIPS, tagValue, type NostrEvent } from '../../shared/protocol.ts';
import { endangersChildren } from '../../shared/safety.ts';
import { aboutPosts, app, follows, isHidden, needPost, net, read, save, store } from './app-state.ts';
import { attachmentsOf, isData, warningOf } from './media.ts';
import { choose, enjoyment, findTwins, learn, machineLike, markSeen, newTaste, topicsOf, type Item, type Pick, type Reaction, type Taste, type Why, type World } from './rank.ts';
import { replyingTo } from './store.ts';
import { botKind, isKnown, isSpam } from './guard.ts';
import { mayLoad, mayPlay } from './ui.tsx';

// Connects the algorithm to the app. What it learns is kept only on this device, encrypted with the account's key.

export let taste = newTaste();
/** Why each post was chosen, kept while the app is open. */
export const reasons = new Map<string, { why: Why[]; signals: number[] }>();
const now = () => Math.floor(Date.now() / 1000);
let owner = '';
let key: Uint8Array | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

type Saved = { owner: string; key: string; data: string };
async function sync() {
  const me = app.me;
  if ((me?.id ?? '') === owner) return;
  const was = owner;
  owner = me?.id ?? '';
  key = null;
  if (was) { taste = newTaste(); reasons.clear(); }
  if (!me) return;
  const saved = read<Saved | null>('taste', null);
  try {
    if (saved?.owner === me.id) {
      const opened = hexToBytes(await me.open(me.id, saved.key));
      const old = JSON.parse(decrypt(saved.data, opened)) as Taste;
      if (owner !== me.id) return;
      if (old.weights?.length === newTaste().weights.length) taste = old;
      key = opened;
      sealed = saved.key;
    } else {
      const fresh = crypto.getRandomValues(new Uint8Array(32));
      const locked = await me.seal(me.id, bytesToHex(fresh));
      if (owner !== me.id) return;
      key = fresh;
      sealed = locked;
    }
  } catch { /* learns for this visit only */ }
  store.touch();
}
let sealed = '';
export function startTaste() { store.listen(sync); sync(); }
function keep() {
  timer ??= setTimeout(() => { timer = null; if (key && owner && app.me?.id === owner) save('taste', { owner, key: sealed, data: encrypt(JSON.stringify(taste), key) } satisfies Saved); }, 1500);
}
export function forgetTaste() { taste = newTaste(); reasons.clear(); keep(); store.touch(); }
export function forgetTopic(name: string) { delete taste.topics[name]; keep(); store.touch(); }

export const isClip = (e: NostrEvent) => CLIPS.includes(e.kind) && attachmentsOf(e).length > 0;
/** Long videos are clips too, but they don't belong in a feed people swipe through. */
const isShort = (e: NostrEvent) => isClip(e) && (SHORT_CLIPS.includes(e.kind) || (attachmentsOf(e)[0].seconds || Infinity) <= 180);
export const isPost = (e: NostrEvent) => (e.kind === 1 && !replyingTo(e)) || e.kind === 20;

export function fansOf(id: string): Set<string> {
  return new Set([...store.likesOf(id).keys(), ...store.repostsOf(id).keys(), ...store.repliesTo(id).map((r) => r.pubkey)].filter((p) => p !== app.me?.id));
}
function toItem(e: NostrEvent): Item {
  const files = attachmentsOf(e);
  const tags = e.tags.filter((t) => t[0] === 't' && t[1]).map((t) => t[1]);
  return { id: e.id, author: e.pubkey, at: e.created_at, topics: topicsOf(`${tagValue(e, 'title') ?? ''} ${e.content}`, tags), seconds: CLIPS.includes(e.kind) ? files[0]?.seconds ?? 0 : 0, fans: [...fansOf(e.id)], easy: files.every((f) => (CLIPS.includes(e.kind) ? mayPlay : mayLoad)(f.url, e.pubkey)) };
}
function world(): World {
  const mine = new Set(follows());
  const circle = new Map<string, number>();
  for (const f of [...mine].slice(0, 400)) for (const t of store.current(3, f)?.tags.slice(0, 1000) ?? []) if (t[0] === 'p' && isHex64(t[1]) && !mine.has(t[1])) circle.set(t[1], (circle.get(t[1]) ?? 0) + 1);
  return { now: now(), follows: mine, circle, fansOf };
}

/** Picks what to show next out of everything your servers have sent. */
export function forYou(kind: 'clips' | 'posts', count: number, before: string[], again = false): NostrEvent[] {
  const skip = new Set(before);
  const test = kind === 'clips' ? isShort : isPost;
  const wanted = store.list((e) => !skip.has(e.id) && test(e) && e.pubkey !== app.me?.id && !isHidden(e) && !isSpam(e) && !(app.prefs.hideBots && botKind(e.pubkey) && !isKnown(e.pubkey)) && !isData(e) && !endangersChildren(`${tagValue(e, 'title') ?? ''} ${e.content}`) && !(app.prefs.hideSensitive && warningOf(e) !== null)).slice(0, 1500);
  // The same thing posted many times counts once. The oldest is kept, because it's the likeliest to be the original.
  const once = new Map<string, NostrEvent>();
  for (const e of wanted) { const f = attachmentsOf(e)[0], text = e.content.trim(); once.set(kind === 'clips' ? f.hash || f.url : text.length > 40 ? text : `${e.pubkey} ${text} ${f?.url ?? ''}`, e); }
  const pool = [...once.values()];
  const shown = before.slice(-6).flatMap((id) => store.posts.get(id) ?? []).map(toItem);
  const times = new Map<string, number[]>();
  for (const e of store.list((x) => isPost(x) || isClip(x))) times.set(e.pubkey, [...(times.get(e.pubkey) ?? []), e.created_at]);
  const machine = (id: string) => (store.profile(id)?.bot ? 1 : machineLike(times.get(id) ?? []));
  const picks: Pick[] = choose(pool.map((e) => ({ ...toItem(e), machine: machine(e.pubkey) })), taste, world(), { count, mix: app.prefs.mix, before: shown, again });
  for (const p of picks) reasons.set(p.item.id, { why: p.why, signals: p.signals });
  return picks.map((p) => store.posts.get(p.item.id)!);
}

export function sawPost(e: NostrEvent) { markSeen(taste, e.id); keep(); }
export function watched(e: NostrEvent, seconds: number) {
  if (seconds < 0.4 || e.pubkey === app.me?.id) return;
  if (app.prefs.learning) { const item = toItem(e); learn(taste, item, reasons.get(e.id)?.signals ?? null, enjoyment(seconds, item.seconds), 1, now()); }
  sawPost(e);
}
const STRENGTH: Record<Reaction, number> = { like: 2.5, reply: 2, repost: 3, save: 3, share: 3, less: 6 };
export function reacted(e: NostrEvent, how: Reaction) {
  if (e.pubkey === app.me?.id || (!app.prefs.learning && how !== 'less')) return;
  learn(taste, toItem(e), reasons.get(e.id)?.signals ?? null, how === 'less' ? 0 : 1, STRENGTH[how], now());
  if (how === 'less') markSeen(taste, e.id);
  keep();
}

/** Finds posts people are liking right now, because the newest posts alone are mostly automatic ones. Says how long the slowest answer took to arrive once it started. */
async function gatherLiked(only: string[], count: number): Promise<number> {
  const liked = new Map<string, Set<string>>(), began = new Map<string, number>();
  let took = 0;
  await net.query([{ kinds: [7], '#k': ['1'], limit: count / 2 }, { kinds: [7, 6], limit: count / 2 }], (e, url) => {
    if (!began.has(url)) began.set(url, Date.now());
    took = Math.max(took, Date.now() - began.get(url)!);
    const id = e.tags.findLast((t) => t[0] === 'e')?.[1];
    if (!isHex64(id) || e.content === '-') return;
    store.add(e);
    liked.set(id, (liked.get(id) ?? new Set()).add(e.pubkey));
  }, { limit: 6000, only });
  const best = [...liked].filter(([id]) => !store.posts.has(id)).sort((a, b) => b[1].size - a[1].size).slice(0, count / 4).map(([id]) => id);
  if (best.length) await net.query([{ ids: best }], (e) => { store.add(e); }, { limit: 4000, only });
  return took;
}
/** Whether a small answer took long to arrive. Big extras are skipped then, because they'd hold up everything after them. */
export const pace = { slow: false };

/** Gathers liked posts as servers connect. It starts small, then asks one server after another, so a slow connection never has more than one answer to wait for. */
export function useLiked(): boolean {
  const [done, setDone] = useState(false);
  const on = net.on.length;
  const asked = useRef(new Set<string>()), asking = useRef(false);
  useEffect(() => {
    if (!on) { const offline = setTimeout(() => setDone(true), 6000); return () => clearTimeout(offline); }
    const timer = setTimeout(async () => {
      if (asking.current) return; // the one under way also gets to servers that connect meanwhile
      asking.current = true;
      const next = () => net.on.map((l) => l.url).filter((url) => !asked.current.has(url));
      const enough = setTimeout(() => setDone(true), 2000); // the feed starts with what there is by now
      if (!asked.current.size) pace.slow = await gatherLiked(next().slice(0, 2), 120) > 900;
      for (let url = next()[0]; url; url = next()[0]) { asked.current.add(url); await gatherLiked([url], pace.slow ? 100 : 400); }
      clearTimeout(enough);
      setDone(true);
      asking.current = false;
    }, 400); // a moment for several to connect at once
    return () => clearTimeout(timer);
  }, [on]);
  return done;
}

/** Asks servers for clips, and for the likes and follows the algorithm compares. */
export function gatherClips(ready: (url: string) => void) {
  const add = (e: NostrEvent) => { store.add(e); };
  const stop = net.subscribe([{ kinds: CLIPS, limit: 300 }], add, { onDone: ready });
  // Servers answer at different speeds, so this looks again for clips that arrived since the last time.
  const asked = new Set<string>();
  const more = [700, 2500, 6000, 15000].map((wait) => setTimeout(() => {
    const ids = store.list(isClip).slice(0, 400).map((e) => e.id).filter((id) => !asked.has(id));
    ids.forEach((id) => asked.add(id));
    for (let n = 0; n < ids.length; n += 150) net.query(aboutPosts(ids.slice(n, n + 150)), add);
    if (wait !== 2500) return;
    const twins = [...findTwins(taste, world())].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([p]) => p);
    if (twins.length) net.query([{ kinds: [7], authors: twins, limit: 300 }], (e) => { store.add(e); const id = e.tags.findLast((x) => x[0] === 'e')?.[1]; if (CLIPS.includes(Number(tagValue(e, 'k'))) && isHex64(id)) needPost(id); });
  }, wait));
  return () => { more.forEach(clearTimeout); stop(); };
}
