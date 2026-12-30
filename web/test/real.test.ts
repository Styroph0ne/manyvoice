import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finalizeEvent, generateSecretKey, verifyEvent } from 'nostr-tools/pure';
import type { NostrEvent } from '../../shared/protocol.ts';
import { endangersChildren, isUnsafe } from '../../shared/safety.ts';
import { attachmentsOf, isData, warningOf } from '../src/media.ts';
import { Net } from '../src/net.ts';
import { machineLike } from '../src/rank.ts';
import { commentTags, Store } from '../src/store.ts';

// Shapes seen on real servers, rebuilt here with made-up people.

const [ana, ben] = [generateSecretKey(), generateSecretKey()];
const T = Math.floor(Date.now() / 1000) - 1000;
const make = (key: Uint8Array, kind: number, content: string, tags: string[][] = [], at = T) => JSON.parse(JSON.stringify(finalizeEvent({ kind, content, tags, created_at: at }, key))) as NostrEvent; // as plain text, the way servers send them
const video = (d: string, at = T, title = 'First') => make(ana, 34236, '', [['d', d], ['title', title], ['imeta', 'url https://host.example/a.mp4', 'm video/mp4; codecs="avc1.640028,mp4a.40.2"', 'duration 6']], at);

test('a video that can be edited keeps its likes and comments after an edit', () => {
  const store = new Store();
  const first = video('trip'), place = `34236:${first.pubkey}:trip`;
  assert.equal(attachmentsOf(first)[0].seconds, 6);
  store.add(first);
  store.add(make(ben, 7, '+', [['e', first.id], ['a', place]]));
  const comment = make(ben, 1111, 'Nice', commentTags(first));
  store.add(comment);
  assert.deepEqual([store.likesOf(first.id).size, store.repliesTo(first.id).length], [1, 1]);
  const second = video('trip', T + 10, 'Better title');
  store.add(second);
  assert.equal(store.posts.has(first.id), false, 'the old version is replaced');
  assert.deepEqual([store.likesOf(second.id).size, store.repliesTo(second.id).length], [1, 1], 'and nothing is lost or counted twice');
  const answer = commentTags(comment);
  assert.ok(answer.some((t) => t[0] === 'A' && t[1] === place) && answer.some((t) => t[0] === 'e' && t[1] === comment.id) && !answer.some((t) => t[0] === 'a'), 'an answer names the video and the comment');
  store.add(make(ben, 5, '', [['a', place]], T + 20));
  assert.equal(store.posts.has(second.id), true, 'nobody else can delete it');
  store.add(make(ana, 5, '', [['a', place]], T + 20));
  assert.equal(store.posts.has(second.id), false, 'its author can');
});

test('sensitive posts are recognized by label or hashtag, and only those', () => {
  assert.equal(warningOf(make(ana, 22, '', [['content-warning', 'blood']])), 'blood');
  assert.equal(warningOf(make(ana, 22, '', [['l', 'nudity', 'content-warning']])), 'nudity');
  assert.match(warningOf(make(ana, 1, '', [['t', 'NSFW']])) ?? '', /NSFW/);
  for (const tag of ['essex', 'sexeducation', 'adulting', 'news']) assert.equal(warningOf(make(ana, 1, '', [['t', tag]])), null, tag);
});

test('data for machines is told apart from words for people', () => {
  assert.equal(isData(make(ana, 1, '{"temp": 21, "unit": "C"}')), true);
  const locked = 'mQ1nPtEXVC8G0WiiT2w1f4nWw9GBxlpDwRmuC37MpBDsRHbjpbW9gCHrUNgT2xnSCh6UPLDFRpH1Xw';
  for (const text of [locked, `${locked}==?iv=zI8NcK7hCZIRi8NcK7hCQ==`]) assert.equal(isData(make(ana, 1, text)), true, 'encrypted text');
  for (const text of ['Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', 'A'.repeat(80), 'https://example.org/a/Very/Long/Address/With/Numbers/123456789/and/MORE/letters/in/it', 'これは空白のない長い日本語の文章です。'.repeat(5), `npub1${'q7x9'.repeat(15)}`]) assert.equal(isData(make(ana, 1, text)), false, text.slice(0, 20));
  for (const text of ['[Verse 1] Hello', '{not data', '42', 'Look: {"a":1}']) assert.equal(isData(make(ana, 1, text)), false, text);
  assert.equal(machineLike(Array.from({ length: 30 }, (_, i) => T + i * 300)), 1, 'every five minutes');
  assert.equal(machineLike(Array.from({ length: 6 }, (_, i) => T + i * 5000)), 0, 'a chatty person');
});

test('expired posts disappear, and checks in the background still refuse forgeries', async () => {
  const store = new Store();
  store.add(make(ana, 1, 'gone', [['expiration', String(T)]]));
  store.add(make(ana, 1, 'here', [['expiration', String(T + 9999)]]));
  assert.deepEqual(store.list(() => true).map((e) => e.content), ['here']);
  const net = new Net();
  let checks = 0;
  net.checker = async (e) => { checks++; return verifyEvent({ ...e }); };
  const good = make(ana, 1, 'mine'), forged = { ...make(ana, 1, 'mine too'), content: 'changed' }, future = make(ana, 1, 'later', [], T + 90000);
  assert.deepEqual(await Promise.all([net.check(good, 'a'), net.check(good, 'b'), net.check(forged, 'a'), net.check(forged, 'b'), net.check(future, 'a')]), [true, true, false, false, false]);
  assert.equal(checks, 3, 'each is checked once');
  assert.equal(await net.check({ ...good, content: 'swapped' }, 'c'), false, 'a known ID with other words is refused');
  assert.deepEqual([...net.seenOn.get(good.id)!], ['a', 'b']);
  assert.equal(net.seenOn.has(forged.id), false);
  net.checker = () => Promise.reject(new Error('no helper'));
  assert.equal(await net.check(make(ana, 1, 'slow way'), 'a'), true);
  assert.equal(await net.check(forged, 'a'), false);
});

test('channels and posts that put children at risk are caught, and ordinary ones are not', () => {
  const channel = (name: string, about = '') => isUnsafe(make(ana, 40, JSON.stringify({ name, about })));
  for (const [name, about] of [['Teens', 'send pics'], ['Under 18', 'Trade photos here'], ['Fun chat', '15 yo and kinky'], ['ＴＥＥＮＳ', 'nsfw']]) assert.equal(channel(name, about), true, name);
  for (const [name, about] of [['Teen book club', 'What we are reading'], ['Gay teens support group', 'You are not alone'], ['Kids football', 'Times and results'], ['Nightlife photos', 'Send pics of your city'], ['Essex news', 'For children and parents'], ['Canteens', 'send photos of lunch']]) assert.equal(channel(name, about), false, name);
  assert.equal(isUnsafe(make(ana, 1, 'hot teen', [['t', 'nsfw']])), true);
  assert.equal(isUnsafe(make(ana, 1, 'New law on child sexual abuse passes', [['t', 'news']])), false, 'news about abuse can be posted and read');
  assert.equal(endangersChildren('New law on child sexual abuse passes'), true, 'but it is not picked by the algorithm');
});
