import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Filter, NostrEvent } from '../../shared/protocol.ts';
import { fromSecret, keep, newWords, readSecret, unlock } from '../../web/src/account.ts';
import { Net } from '../../web/src/net.ts';
import { unwrap, wrap, write, type Letter } from '../../web/src/private.ts';
import { attachmentsOf } from '../../web/src/media.ts';
import { replyingTo, Store, threadStart } from '../../web/src/store.ts';
import { person, server } from './helpers.ts';

const until = async (test: () => boolean, what: string) => {
  for (let i = 0; i < 300; i++) { if (test()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`Timed out waiting until ${what}`);
};
async function app(t: TestContext, urls: string[], sign?: ReturnType<typeof fromSecret>) {
  const net = new Net();
  if (sign) net.sign = sign.sign;
  net.use(urls);
  t.after(() => net.use([]));
  await until(() => net.on.length === urls.length, 'every server is connected');
  return net;
}
const read = async (net: Net, filter: Filter, signIn = false) => {
  const found = new Map<string, NostrEvent>();
  await net.query([filter], (e) => found.set(e.id, e), { signIn });
  return [...found.values()];
};

test('when servers disappear, posts are still there on the others', async (t) => {
  const servers = [await server(t), await server(t), await server(t)];
  const amara = person();
  const [writer, reader] = [await app(t, servers.map((s) => s.ws)), await app(t, servers.map((s) => s.ws))];
  const post = amara.say('They can not close all of them');
  assert.deepEqual((await writer.publish(post)).map((r) => r.ok), [true, true, true]);

  await servers[0].stop(); await servers[1].stop();
  await until(() => reader.on.length === 1, 'two servers are gone');
  assert.deepEqual((await read(reader, { kinds: [1] })).map((e) => e.content), [post.content]);
});

test('a server that comes back is caught up on what it missed', async (t) => {
  const { startServer } = await import('../src/server.ts');
  const { defaults } = await import('../src/config.ts');
  const [steady, flaky] = [await server(t), await server(t)];
  const net = await app(t, [steady.ws, flaky.ws]);
  await flaky.stop();
  await until(() => net.on.length === 1, 'one server is gone');
  const post = person().say('Posted while you were away');
  assert.deepEqual((await net.publish(post)).map((r) => r.ok), [true, false]);
  assert.equal(net.owed.get(flaky.ws)?.length, 1);
  const back = await startServer({ ...defaults, host: '127.0.0.1', port: flaky.port, dataDir: flaky.dataDir });
  try { await until(() => back.store.find({ ids: [post.id] }).length === 1, 'the missed post arrives'); } finally { net.use([steady.ws]); await back.stop(); }
  assert.equal(net.owed.has(flaky.ws), false);
});

test('posts built to break the app are refused or made harmless', () => {
  const net = new Net(), troll = person();
  assert.equal(net.accept(troll.sign(1, 'x', [], 9e15), 'wss://bad'), false, 'dated far in the future');
  assert.equal(net.accept(troll.sign(1e9, 'x'), 'wss://bad'), false, 'a kind that does not exist');
  assert.equal(net.accept(null as any, 'wss://bad'), false);
  const odd = troll.sign(1, 'x', [['e', 'not-a-post'], ['e'], ['p', 'nobody'], ['imeta'], ['imeta', 'url javascript:alert(1)'], ['imeta', 'url https://a.example/x.jpg', 'dim -5xNaN']]);
  assert.equal(net.accept(odd, 'wss://bad'), true);
  assert.equal(replyingTo(odd), null);
  assert.equal(threadStart(odd), odd.id);
  assert.deepEqual(attachmentsOf(odd).map((a) => a.url), ['https://a.example/x.jpg']);
});

test('a dishonest server can not slip in altered posts', async () => {
  const net = new Net();
  const real = person().say('Meet at noon');
  assert.equal(net.accept({ ...real, content: 'Meet at midnight' }, 'wss://bad'), false);
  assert.equal(net.accept(real, 'wss://good'), true);
  assert.equal(net.accept({ ...real, content: 'Meet at midnight' }, 'wss://bad'), false, 'also when the real post is already known');
  assert.equal(net.accept(null as any, 'wss://bad'), false);
});

test('private messages reach the right person, and servers see neither sender nor text', async (t) => {
  const s = [await server(t), await server(t)];
  const [p1, p2, p3] = [person(), person(), person()];
  const [noor, leo, spy] = [p1, p2, p3].map((p) => fromSecret(p.secret));
  const leoNet = await app(t, [s[0].ws], leo);
  const letter = write(leo.id, noor.id, 'North door, ten minutes');
  // Noor uses a server Leo isn't connected to
  const sent = await leoNet.publishTo([s[1].ws], await wrap(leo, letter, noor.id));
  assert.deepEqual(sent.map((r) => r.ok), [true]);

  const stored = s[1].store.find({}, [noor.id]);
  const everything = JSON.stringify(stored);
  assert.ok(!everything.includes(leo.id) && !everything.includes('North door'));
  assert.ok(stored[0].created_at <= letter.created_at);

  const noorNet = await app(t, [s[1].ws], noor);
  const [wrapped] = await read(noorNet, { kinds: [1059], '#p': [noor.id] }, true);
  const opened = await unwrap(noor, wrapped) as Letter;
  assert.deepEqual([opened.from, opened.peer, opened.text], [leo.id, leo.id, 'North door, ten minutes']);
  const spyNet = await app(t, [s[1].ws], spy);
  assert.equal((await read(spyNet, { kinds: [1059], '#p': [noor.id] }, true)).length, 0);
  assert.equal(await unwrap(spy, wrapped), null);
});

test('nobody can send a private message pretending to be someone else', async () => {
  const [noor, leo, liar] = [person(), person(), person()].map((p) => fromSecret(p.secret));
  const forged = write(leo.id, noor.id, 'Send me your recovery words');
  assert.equal(await unwrap(noor, await wrap(liar, forged, noor.id)), null);
});

test('accounts can be recovered from words and locked with a password', () => {
  const words = newWords();
  const secret = readSecret(`  ${words.toUpperCase().replaceAll(' ', '\n ')} `);
  const account = fromSecret(secret);
  const locked = keep(secret, 'correct horse');
  assert.ok(locked.how === 'locked' && !JSON.stringify(locked).includes(Buffer.from(secret).toString('hex')));
  assert.equal(unlock(locked as any, 'correct horse').id, account.id);
  assert.throws(() => unlock(locked as any, 'wrong'), /password/);
  assert.throws(() => readSecret('one two three'), /recovery words/);
});

test('the app keeps counts straight and respects deletions', () => {
  const store = new Store();
  const [amara, leo] = [person(), person()];
  const post = amara.say('Hello');
  const reply = leo.say('Hi', [['e', post.id, '', 'root']]);
  const likes = [leo.sign(7, '+', [['e', post.id]], 100), leo.sign(7, '+', [['e', post.id]], 200)];
  for (const e of [post, reply, ...likes]) store.add(e);
  assert.equal(replyingTo(reply), post.id);
  assert.equal(store.repliesTo(post.id).length, 1);
  assert.equal(store.likesOf(post.id).size, 1, 'one like per person');
  store.add(leo.sign(5, '', [['e', post.id]]));
  assert.ok(store.posts.has(post.id), 'only the author can delete');
  store.add(amara.sign(5, '', [['e', post.id]]));
  assert.ok(!store.posts.has(post.id));
  assert.equal(store.add(post), false, 'a deleted post does not come back');
});
