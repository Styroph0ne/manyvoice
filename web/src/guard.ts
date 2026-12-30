import { COMMENT, isHex64, type NostrEvent } from '../../shared/protocol.ts';
import { Crowd, judge, postsLikeABot, readText, type Reading, type Reason } from '../../shared/spam.ts';
import { app, follows, needPerson, setPrefs, store } from './app-state.ts';
import { isData } from './media.ts';
import { replyingTo } from './store.ts';

// Decides what's probably spam or automatic. It runs on this device, the reader can always look at what was hidden, and people they know are never hidden.

const crowd = new Crowd();
const times = new Map<string, number[]>();
const readings = new WeakMap<object, Reading>();
/** Verdicts based on many accounts saying the same thing stay put, even after the wording itself is forgotten. */
const caught = new Map<string, Reason[]>();
const machines = new Map<string, { n: number; is: boolean }>();
const TEXTS = [1, 42, COMMENT];

store.onSee = (e) => {
  if (!TEXTS.includes(e.kind)) return;
  crowd.add(e.id, e.pubkey, e.content);
  if (e.kind !== 1 || replyingTo(e)) return;
  const mine = times.get(e.pubkey) ?? [];
  times.set(e.pubkey, [...mine, e.created_at].slice(-60));
  if (!machines.get(e.pubkey)?.is && (crowd.repeats(e.id, e.pubkey) >= 8 || crowd.pushes(e.id, e.pubkey) >= 5)) machines.set(e.pubkey, { n: Infinity, is: true });
};

let known = new Set<string>(), knownAt = 0;
/** You, people you follow, people they follow, people you've answered or written to, and anyone you've said isn't spam. */
export function isKnown(id: string): boolean {
  if (id === app.me?.id || follows().includes(id) || app.prefs.trusted.includes(id)) return true;
  if (Date.now() - knownAt > 2000) {
    knownAt = Date.now();
    known = new Set();
    for (const f of follows().slice(0, 400)) for (const t of store.current(3, f)?.tags.slice(0, 1000) ?? []) if (t[0] === 'p' && isHex64(t[1])) known.add(t[1]);
    if (app.me) {
      for (const e of store.posts.values()) if (e.pubkey === app.me.id && TEXTS.includes(e.kind)) { const to = replyingTo(e), p = to && store.posts.get(to)?.pubkey; if (p) known.add(p); }
      for (const l of app.letters.values()) if (l.from === app.me.id) known.add(l.peer);
    }
  }
  return known.has(id);
}

/** 'says' if the account calls itself a bot, 'seems' if it posts like one. */
export function botKind(id: string): 'says' | 'seems' | null {
  if (store.profile(id)?.bot) return 'says';
  if (isKnown(id)) return null;
  const all = times.get(id) ?? [], old = machines.get(id);
  if (old && (old.is || old.n === all.length)) return old.is ? 'seems' : null;
  const is = postsLikeABot(all);
  machines.set(id, { n: all.length, is });
  return is ? 'seems' : null;
}

/** Why a post looks like spam, or null if it doesn't. */
export function spamReasons(e: NostrEvent): Reason[] | null {
  if (!TEXTS.includes(e.kind) || isKnown(e.pubkey)) return null;
  const done = caught.get(e.id);
  if (done) return done;
  let reading = readings.get(e);
  if (!reading) readings.set(e, (reading = readText(e.content)));
  if (!reading.link && !reading.long && !reading.scam) return null;
  const answer = e.kind === COMMENT || !!replyingTo(e);
  if (answer && reading.link) needPerson(e.pubkey); // whether they have a profile is one of the clues
  const { score, why } = judge({ ...reading, copies: crowd.copies(e.id, e.pubkey), sharing: crowd.sharing(e.id, e.pubkey), answer, named: !!store.profile(e.pubkey)?.name, mentions: e.tags.filter((t) => t[0] === 'p').length, bot: botKind(e.pubkey) !== null });
  if (score < 1) return null;
  if (why.includes('copies')) { caught.set(e.id, why); if (caught.size > 5000) caught.delete(caught.keys().next().value!); }
  return why;
}
export const isSpam = (e: NostrEvent) => app.prefs.hideSpam && spamReasons(e) !== null;

export function letterIsSpam(peer: string, texts: string[]): boolean {
  if (!app.prefs.hideSpam || isKnown(peer)) return false;
  return texts.some((text) => { const r = readText(text); return r.scam + (r.link && !store.profile(peer)?.name ? 0.5 : 0) >= 1; });
}

/** Splits replies or activity into what to show and what to fold away. */
export function sift(all: NostrEvent[]): { good: NostrEvent[]; spam: NostrEvent[] } {
  const good: NostrEvent[] = [], spam: NostrEvent[] = [];
  for (const e of all) (isSpam(e) ? spam : good).push(e);
  return { good, spam };
}
/** Tidies a feed of strangers. A message repeated by many accounts still appears once, so nobody can bury one by spreading it. */
export function siftFeed(all: NostrEvent[]): { good: NostrEvent[]; spam: NostrEvent[]; bots: NostrEvent[] } {
  const good: NostrEvent[] = [], spam: NostrEvent[] = [], bots: NostrEvent[] = [], shown = new Set<number | string>();
  for (const e of all) {
    const { id, pubkey } = e;
    const why = app.prefs.hideSpam ? spamReasons(e) : null;
    if (why && !(why.length === 1 && why[0] === 'copies' && !replyingTo(e))) spam.push(e);
    else if (!why && app.prefs.hideBots && !isKnown(pubkey) && (botKind(pubkey) || isData(e))) bots.push(e);
    else if (why || (app.prefs.hideSpam && !isKnown(pubkey) && readings.get(e)?.long && (crowd.copies(id, pubkey) >= 2 || crowd.repeats(id, pubkey) >= 3 || crowd.isTemplate(id, pubkey)))) (crowd.alreadyShown(id, pubkey, shown) ? spam : good).push(e);
    else good.push(e);
  }
  return { good, spam, bots };
}

export function trust(id: string) { setPrefs({ trusted: [...new Set([...app.prefs.trusted, id])].slice(-2000) }); }
