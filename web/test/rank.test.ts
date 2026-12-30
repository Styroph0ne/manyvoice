import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choose, enjoyment, leaning, learn, markSeen, newTaste, topicsOf, type Item, type World, onManyLists } from '../src/rank.ts';

// A made-up network with hidden tastes. The algorithm sees only what a real app would see: who liked what, and how long each clip was watched.

const T = 1_800_000_000;
function dice(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
const TOPICS = ['cooking', 'travel', 'music', 'news', 'plants', 'football', 'code', 'cats', 'history', 'dance', 'cars', 'jokes'];
const id = (kind: string, n: number) => (kind + n).padEnd(20, '.');

function network(seed: number, { bots = 0 } = {}) {
  const random = dice(seed);
  const some = <T,>(from: T[], n: number) => { const a = [...from]; return Array.from({ length: n }, () => a.splice(Math.floor(random() * a.length), 1)[0]); };
  const people = Array.from({ length: 220 }, (_, n) => ({ id: id('person', n), loves: some(TOPICS, 3) }));
  const quality = new Map<string, number>();
  const items: Item[] = Array.from({ length: 900 }, (_, n) => {
    const topic = TOPICS[Math.floor(random() * TOPICS.length)];
    const item: Item = { id: id('clip', n), author: id('maker', Math.floor(random() * 150)), at: T - Math.floor(random() * 5 * 86400), topics: [topic], seconds: 8 + Math.floor(random() * 40), fans: [], easy: true };
    quality.set(item.id, random());
    for (const p of people) if (random() < (p.loves.includes(topic) ? 0.12 : 0.01) * (0.4 + quality.get(item.id)!)) item.fans.push(p.id);
    return item;
  });
  const spam = new Set<string>();
  if (bots) for (let n = 0; n < 60; n++) {
    const item: Item = { id: id('spam', n), author: id('spammer', n), at: T - 60, topics: some(TOPICS, n % 2 ? 8 : 1), seconds: 10, fans: Array.from({ length: n % 3 ? bots : 0 }, (_, b) => id('bot', b)).filter(() => random() < 0.9), easy: true };
    spam.add(item.id); items.push(item);
  }
  const me = { loves: some(TOPICS, 3) };
  const follows = new Set(some(people, 8).map((p) => p.id));
  const world: World = { now: T, follows, circle: new Map(some(people, 40).map((p) => [p.id, 1 + Math.floor(random() * 3)])), fansOf: (x) => byId.get(x)?.fans ?? [] };
  const byId = new Map(items.map((i) => [i.id, i]));
  const enjoys = (i: Item, loves = me.loves) => (spam.has(i.id) ? 0.03 : (loves.includes(i.topics[0]) ? 0.62 : 0.12) + 0.25 * quality.get(i.id)!);
  /** Watches clips one screen at a time, as a person swiping would. */
  const watch = (views: number, taste = newTaste(), loves = me.loves) => {
    const shown: Item[] = [];
    while (shown.length < views) for (const p of choose(items, taste, world, { count: 5, before: shown, random })) {
      const watched = random() < enjoys(p.item, loves) ? p.item.seconds * (0.8 + random() * 0.5) : 0.5 + random() * 2.5;
      learn(taste, p.item, p.signals, enjoyment(watched, p.item.seconds), 1, T);
      markSeen(taste, p.item.id);
      shown.push(p.item);
    }
    return { shown, taste };
  };
  return { items, world, me, spam, enjoys, watch, random };
}
const mean = (a: number[]) => a.reduce((n, x) => n + x, 0) / a.length;
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

test('it learns what someone enjoys, and beats newest-first and most-liked', () => {
  const result = SEEDS.map((seed) => {
    const n = network(seed);
    const { shown } = n.watch(150);
    const score = (list: Item[]) => mean(list.map((i) => n.enjoys(i)));
    return { early: score(shown.slice(0, 15)), late: score(shown.slice(75)), newest: score(n.items.toSorted((a, b) => b.at - a.at).slice(0, 150)), liked: score(n.items.toSorted((a, b) => b.fans.length - a.fans.length).slice(0, 150)) };
  });
  const [early, late, newest, liked] = (['early', 'late', 'newest', 'liked'] as const).map((k) => mean(result.map((r) => r[k])));
  console.log(`enjoyed: newest first ${(newest * 100).toFixed(0)}%, most liked ${(liked * 100).toFixed(0)}%, For you: first 15 ${(early * 100).toFixed(0)}%, after 75 ${(late * 100).toFixed(0)}%`);
  assert.ok(late > newest * 1.6, 'much better than newest first');
  assert.ok(late > liked * 1.4, 'much better than most liked');
  assert.ok(late > early, 'improves with use');
});

test('it notices when tastes change', () => {
  const gain = SEEDS.map((seed) => {
    const n = network(seed);
    const { taste } = n.watch(120);
    const changed = TOPICS.filter((t) => !n.me.loves.includes(t)).slice(0, 3);
    const { shown } = n.watch(150, taste, changed);
    return [mean(shown.slice(0, 20).map((i) => n.enjoys(i, changed))), mean(shown.slice(100).map((i) => n.enjoys(i, changed)))];
  });
  const [before, after] = [mean(gain.map((g) => g[0])), mean(gain.map((g) => g[1]))];
  console.log(`after a change of taste: ${(before * 100).toFixed(0)}% at first, ${(after * 100).toFixed(0)}% later`);
  assert.ok(after > before * 1.5);
});

// Half the spam uses one well-chosen hashtag, a third hides its fake fans, and every fake account behaves slightly differently.
test('1,000 fake accounts can not buy their way in', () => {
  const share = SEEDS.map((seed) => {
    const n = network(seed, { bots: 1000 });
    const { shown } = n.watch(100);
    const top = n.items.toSorted((a, b) => b.fans.length - a.fans.length).slice(0, 100);
    return [shown.filter((i) => n.spam.has(i.id)).length / 100, top.filter((i) => n.spam.has(i.id)).length / 100];
  });
  const [mine, liked] = [mean(share.map((s) => s[0])), mean(share.map((s) => s[1]))];
  console.log(`spam shown: For you ${(mine * 100).toFixed(1)}%, most liked ${(liked * 100).toFixed(0)}%`);
  assert.ok(mine < 0.06, `${mine}`);
});

test('it keeps things varied and gives unknown creators a place', () => {
  for (const seed of SEEDS.slice(0, 6)) {
    const n = network(seed);
    const { shown, taste } = n.watch(120);
    for (let i = 1; i < shown.length; i++) assert.notEqual(shown[i].author, shown[i - 1].author, 'never the same person twice in a row');
    assert.ok(new Set(shown.slice(-40).flatMap((i) => i.topics)).size >= 4, 'more than their three favourites');
    assert.equal(new Set(shown.map((i) => i.id)).size, shown.length, 'nothing shown twice');
    const next = choose(n.items, taste, n.world, { count: 12, random: n.random });
    assert.ok(next.some((p) => p.why[0]?.signal === 'new'));
  }
});

test('"less like this" works at once, and odd input is harmless', () => {
  const taste = newTaste();
  const item = (topics: string[], n = 0): Item => ({ id: id('x', n), author: id('a', n), at: T, topics, seconds: 0, fans: [], easy: true });
  const world: World = { now: T, follows: new Set(), circle: new Map(), fansOf: () => [] };
  learn(taste, item(['football']), null, 0, 5, T);
  assert.ok(leaning(taste.topics.football, T) < -0.6);
  assert.ok(leaning(taste.topics.football, T + 90 * 86400) > leaning(taste.topics.football, T), 'fades with time');
  learn(taste, item(['constructor', '__proto__', 'toString'], 1), null, 1, 1, T);
  const picks = choose([item(['constructor', '__proto__'], 2), item([], 3), { ...item(['x'], 4), at: 9e15, seconds: -1 }], taste, world);
  assert.equal(picks.length, 3);
  assert.ok(picks.every((p) => Number.isFinite(p.score)));
  assert.deepEqual(choose([], taste, world), []);
  assert.deepEqual(topicsOf('ignored when tagged', ['Cooking', 'cooking', '']), ['cooking']);
  assert.ok(topicsOf('Привет из библиотеки у реки', []).includes('библиотеки'));
  assert.ok(topicsOf('今日は料理をします', []).length > 0);
  assert.equal(enjoyment(1, 10), 0);
  assert.ok(enjoyment(12, 10) > enjoyment(10, 10) && enjoyment(45, 120) > 0.7);
});

test('bots that copy one follow list can’t make someone look popular', () => {
  const people = (from: number, n: number) => Array.from({ length: n }, (_, i) => `p${from + i}`);
  const farm = Array.from({ length: 40 }, (_, i) => [...people(1000, 190), `bot${i}`]);
  const real = [[...people(0, 30), 'ana', 'ben'], [...people(20, 40), 'ana', 'ben'], [...people(70, 25), 'ana'], [...people(100, 60), 'ana', 'ben']];
  const popular = onManyLists([...farm, ...real], 3);
  assert.deepEqual([...popular].sort(), [['ana', 4], ['ben', 3]]);
  assert.equal(onManyLists(farm, 3).size, 0);
});
