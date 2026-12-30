// The "For you" algorithm. It runs entirely on the reader's own device, and what it learns is never sent anywhere.
//
// 1. Score    Eight signals estimate how much this person will enjoy each post.
// 2. Learn    Every view adjusts what they like and how much each signal matters to them.
// 3. Protect  On an open network anyone can make 10,000 accounts, so a stranger's like counts for very little.
// 4. Vary     The order avoids repeating people and subjects, and saves places for creators they've never seen.

export type Item = {
  id: string; author: string; at: number; topics: string[]; seconds: number;
  /** Everyone who liked, reposted or commented. */
  fans: string[];
  /** False if showing it would reveal the reader's internet address to an unfamiliar host. */
  easy: boolean;
  /** From 0 to 1, how much the author posts like a machine. */
  machine?: number;
};
export type World = {
  now: number;
  follows: Set<string>;
  /** People followed by the people you follow, and by how many of them. */
  circle: Map<string, number>;
  fansOf: (id: string) => Iterable<string>;
};
export const SIGNALS = ['base', 'topics', 'author', 'length', 'twins', 'friends', 'popular', 'fresh', 'follow'] as const;
export type Signal = (typeof SIGNALS)[number];
export type Mix = 'familiar' | 'balanced' | 'adventurous';
/** Good and bad experiences, and the day they were last updated. Old ones slowly fade. */
type Evidence = [good: number, bad: number, day: number];
export type Taste = {
  topics: Record<string, Evidence>; people: Record<string, Evidence>; lengths: Record<string, Evidence>;
  weights: number[]; moved: number[];
  /** Recent posts and how much each was enjoyed, from 0 to 1. */
  past: [id: string, enjoyed: number][];
  seen: string[];
};
export type Why = { signal: Signal | 'new'; detail: string };
export type Pick = { item: Item; signals: number[]; score: number; why: Why[] };

const START: Record<Signal, number> = { base: -0.4, topics: 2.4, author: 1.5, length: 0.5, twins: 1.4, friends: 1, popular: 0.8, fresh: 0.6, follow: 0.9 };
const PRIOR = SIGNALS.map((s) => START[s]);
export const newTaste = (): Taste => ({ topics: {}, people: {}, lengths: {}, weights: [...PRIOR], moved: SIGNALS.map(() => 0), past: [], seen: [] });

const FADE_DAYS = 30;
const day = (now: number) => Math.floor(now / 86400);
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const lengthOf = (s: number) => (!s ? 'any' : s < 15 ? 'short' : s < 60 ? 'medium' : 'long');

function recall(e: Evidence | undefined, now: number): [good: number, bad: number] {
  if (!e) return [0, 0];
  const left = 0.5 ** (Math.max(0, day(now) - e[2]) / FADE_DAYS);
  return [e[0] * left, e[1] * left];
}
/** From -1 (dislikes) to 1 (likes). Stays near 0 until there's enough to go on. */
export function leaning(e: Evidence | undefined, now: number) { const [g, b] = recall(e, now); return (g - b) / (g + b + 2); }
const amount = (e: Evidence | undefined, now: number) => { const [g, b] = recall(e, now); return g + b; };
const own = <T,>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

/** People who enjoyed what you enjoyed. Those who like everything tell us nothing, so they end up near zero. */
export function findTwins(taste: Taste, world: World): Map<string, number> {
  const past = taste.past.slice(-400);
  const usual = past.reduce((n, [, y]) => n + y, 0) / (past.length || 1);
  const agree = new Map<string, { sum: number; n: number; print: number }>();
  past.forEach(([id, y], i) => {
    for (const p of world.fansOf(id)) {
      const a = agree.get(p) ?? { sum: 0, n: 0, print: 7 };
      a.sum += y - usual; a.n++; a.print = (Math.imul(a.print, 31) + i) | 0;
      agree.set(p, a);
    }
  });
  const twins = new Map<string, number>();
  const prints = new Set<number>();
  for (const [p, a] of [...agree].sort((x, y) => y[1].sum - x[1].sum)) {
    if (a.sum <= 0) break;
    // Accounts that behave exactly alike are probably one person, so only the first counts.
    if (a.n < 2 || (!world.follows.has(p) && prints.has(a.print))) continue;
    prints.add(a.print);
    twins.set(p, a.sum / (a.n + 2));
  }
  return twins;
}

function measure(item: Item, taste: Taste, world: World, twins: Map<string, number>): number[] {
  const { now, follows, circle } = world;
  const topics = item.topics.map((t) => own(taste.topics, t));
  // An average, so piling on hashtags dilutes a post instead of boosting it.
  const topicFit = topics.length ? topics.reduce((n, t) => n + leaning(t, now), 0) / topics.length : 0;
  let friends = 0, trusted = 0, strangers = 0;
  const alike: number[] = [];
  for (const p of item.fans) {
    if (p === item.author) continue;
    if (follows.has(p)) { friends++; trusted++; }
    else if (circle.has(p)) trusted += 0.3 + 0.1 * Math.min(5, circle.get(p)!);
    else strangers++;
    const t = twins.get(p);
    if (t) alike.push(t);
  }
  const weight = trusted + Math.min(1.2, 0.2 * Math.log2(1 + strangers));
  const hours = Math.max(0, now - item.at) / 3600;
  return [
    1, topicFit, leaning(own(taste.people, item.author), now), leaning(own(taste.lengths, lengthOf(item.seconds)), now),
    Math.tanh(alike.sort((a, b) => b - a).slice(0, 5).reduce((n, t) => n + t, 0) * 1.5),
    Math.tanh(friends / 2), Math.tanh(Math.log1p(weight)) * 0.5 ** (hours / 96), 0.5 ** (hours / 48), follows.has(item.author) ? 1 : 0,
  ];
}

const MIX: Record<Mix, { wander: number; every: number }> = { familiar: { wander: 0.15, every: 12 }, balanced: { wander: 0.45, every: 6 }, adventurous: { wander: 1, every: 3 } };
const PER_PERSON = 6;

/** Chooses what comes next. `before` is what was just shown, so variety carries on from there. */
export function choose(items: Item[], taste: Taste, world: World, { count = 10, mix = 'balanced' as Mix, before = [] as Item[], random = Math.random, again = false } = {}): Pick[] {
  const seen = new Set(taste.seen);
  const twins = findTwins(taste, world);
  const each = new Map<string, number>();
  const pool = items.toSorted((a, b) => b.at - a.at).filter((i) => {
    if (!again && seen.has(i.id.slice(0, 16))) return false;
    const n = (each.get(i.author) ?? 0) + 1;
    each.set(i.author, n);
    return n <= (world.follows.has(i.author) ? PER_PERSON * 3 : PER_PERSON);
  }).map((item) => {
    const signals = measure(item, taste, world, twins);
    const known = item.topics.reduce((n, t) => n + amount(own(taste.topics, t), world.now), 0) + amount(own(taste.people, item.author), world.now);
    const wander = (random() + random() + random() - 1.5) * 2 * MIX[mix].wander / Math.sqrt(1 + known);
    const score = signals.reduce((n, x, i) => n + x * taste.weights[i], 0) + wander - (item.easy ? 0 : 0.6) - (world.follows.has(item.author) ? 0 : 1.5 * (item.machine ?? 0));
    return { item, signals, score, unknown: !own(taste.people, item.author) && !world.follows.has(item.author) && item.fans.length < 20 && !((item.machine ?? 0) > 0.5), luck: random() };
  });

  const chosen: Pick[] = [];
  const shown = [...before];
  while (chosen.length < count && pool.length) {
    const recent = shown.slice(-6).reverse();
    const cost = (i: Item) => recent.reduce((n, r, ago) => n + (r.author === i.author ? 3 / (1 + ago * 0.4) : 0) + (r.topics.some((t) => i.topics.includes(t)) ? 0.55 / (1 + ago) : 0), 0);
    const turn = shown.length % MIX[mix].every === MIX[mix].every - 1;
    // Places set aside for creators this person hasn't met and few people have found, chosen by luck and shared interests.
    const news = turn ? pool.filter((p) => p.unknown) : [];
    const from = news.length ? news : pool;
    const value = (p: (typeof pool)[number]) => (news.length ? p.luck + p.signals[7] * 0.3 + p.signals[1] * 0.8 : p.score) - cost(p.item);
    let best = from[0], top = -Infinity;
    for (const p of from) { const v = value(p); if (v > top) { top = v; best = p; } }
    pool.splice(pool.indexOf(best), 1);
    chosen.push({ item: best.item, signals: best.signals, score: best.score, why: news.length ? [{ signal: 'new', detail: '' }] : explain(best.item, best.signals, taste, world) });
    shown.push(best.item);
  }
  return chosen;
}

function explain(item: Item, signals: number[], taste: Taste, world: World): Why[] {
  return SIGNALS.map((signal, i) => ({ signal, part: signals[i] * taste.weights[i] })).filter((s) => s.signal !== 'base' && s.signal !== 'length' && s.part > 0.12)
    .map((s) => (s.signal === 'fresh' ? { ...s, part: 0 } : s)) // being new is the least useful reason, so it goes last
    .sort((a, b) => b.part - a.part).slice(0, 3).map(({ signal }) => ({
      signal, detail: signal === 'topics' ? item.topics.toSorted((a, b) => leaning(own(taste.topics, b), world.now) - leaning(own(taste.topics, a), world.now))[0]
        : signal === 'friends' ? item.fans.filter((p) => world.follows.has(p)).slice(0, 3).join() : '',
    }));
}

/** People who appear on at least this many follow lists. Bots copy one list many times to promote someone, so lists that are nearly the same count once. */
export function onManyLists(lists: string[][], least: number): Map<string, number> {
  const kept: Set<string>[] = [];
  for (const list of lists.map((l) => new Set(l)).sort((a, b) => b.size - a.size)) {
    if (!list.size || kept.some((k) => { let same = 0; for (const p of list) if (k.has(p)) same++; return list.size > 5 && same / list.size > 0.8; })) continue;
    kept.push(list);
  }
  const count = new Map<string, number>();
  for (const k of kept) for (const p of k) count.set(p, (count.get(p) ?? 0) + 1);
  return new Map([...count].filter(([, n]) => n >= least));
}

/** How machine-like a posting habit is, from the times of someone's posts. Several an hour, for hours, is rarely a person. */
export function machineLike(times: number[]): number {
  if (times.length < 4) return 0;
  const hours = Math.max(1, (Math.max(...times) - Math.min(...times)) / 3600);
  return Math.min(1, Math.max(0, times.length / hours - 2) / 4);
}

export type Reaction = 'like' | 'reply' | 'repost' | 'save' | 'share' | 'less';
/** Turns watching time into enjoyment. Leaving within two seconds is a clear no. Long clips needn't be finished to count. */
export function enjoyment(watched: number, length: number): number {
  const part = length ? watched / length : watched / 20;
  if (watched < 2 && part < 0.6) return 0;
  return Math.min(1, 0.75 * Math.min(1, Math.max(part, watched / 40)) + 0.25 * Math.min(1, Math.max(0, part - 1)));
}

/** Learns from one experience. `strength` is higher for deliberate choices, such as a like, than for watching. */
export function learn(taste: Taste, item: Item, signals: number[] | null, enjoyed: number, strength: number, now: number) {
  const update = (map: Record<string, Evidence>, key: string, by: number) => { const [g, b] = recall(own(map, key), now); map[key] = [g + enjoyed * by, b + (1 - enjoyed) * by, day(now)]; };
  for (const t of item.topics) update(taste.topics, t, strength);
  update(taste.people, item.author, strength);
  if (item.seconds) update(taste.lengths, lengthOf(item.seconds), strength / 3);
  if (signals) {
    const wrong = (sigmoid(signals.reduce((n, x, i) => n + x * taste.weights[i], 0)) - enjoyed) * Math.min(2, strength);
    signals.forEach((x, i) => {
      const step = wrong * x + 0.004 * (taste.weights[i] - PRIOR[i]);
      taste.moved[i] += step * step;
      const next = taste.weights[i] - (0.25 * step) / Math.sqrt(1 + taste.moved[i]);
      taste.weights[i] = i ? Math.min(5, Math.max(0, next)) : next;
    });
  }
  const old = taste.past.findIndex((p) => p[0] === item.id);
  if (old >= 0) taste.past[old][1] = strength > 1 ? enjoyed : Math.max(taste.past[old][1], enjoyed);
  else taste.past.push([item.id, enjoyed]);
  if (taste.past.length > 500) taste.past.splice(0, 100);
  for (const map of [taste.topics, taste.people]) {
    const keys = Object.keys(map);
    if (keys.length > 600) for (const k of keys.sort((a, b) => amount(map[a], now) - amount(map[b], now)).slice(0, 200)) delete map[k];
  }
}
export function markSeen(taste: Taste, id: string) {
  const short = id.slice(0, 16);
  if (!taste.seen.includes(short)) taste.seen.push(short);
  if (taste.seen.length > 3000) taste.seen.splice(0, 500);
}

const DULL = new Set('about after again also because been before being could does doing down from have here into just like more most much only other over really should some such than that their them then there these they this those through very want well were what when where which while will with would your youre dont cant https http'.split(' '));
/** What a post is about: its hashtags or, if it has none, its more unusual words, in any language. */
export function topicsOf(text: string, tags: string[]): string[] {
  const clean = (t: string) => t.toLowerCase().normalize('NFKC').slice(0, 40);
  if (tags.length) return [...new Set(tags.map(clean).filter(Boolean))].slice(0, 8);
  const plain = text.replace(/https?:\/\/\S+|nostr:\S+/g, ' ').slice(0, 600);
  const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(plain)].filter((w) => w.isWordLike).map((w) => clean(w.segment).replace(/['’]/g, ''));
  return [...new Set(words.filter((w) => !DULL.has(w) && !/^\d+$/.test(w) && w.length >= (/^[a-z]+$/.test(w) ? 4 : 2)))].sort((a, b) => b.length - a.length).slice(0, 5);
}
