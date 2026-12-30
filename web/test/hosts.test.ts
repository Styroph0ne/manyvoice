import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { WebSocketServer } from 'ws';
import { person, server } from '../../server/test/helpers.ts';
import { app, FREE_HOSTS, whereFilesGo } from '../src/app-state.ts';
import { fromSecret } from '../src/account.ts';
import { attachmentsOf, erase, toTag, upload, type Ready } from '../src/media.ts';
import { Net } from '../src/net.ts';

const photo = (fill: number): Ready => ({ file: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(3000).fill(fill)]), type: 'image/jpeg', width: 10, height: 10, preview: '' });
const at = (s: { http: string }, max = 1e6) => ({ url: s.http, max });

/** A host that says yes but keeps something other than what it was given, as some do to save space. */
async function meddler(t: TestContext) {
  const http = createServer((req, res) => { req.resume().on('end', () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ sha256: createHash('sha256').update('smaller').digest('hex') }))); });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  t.after(() => http.close());
  return { http: `http://127.0.0.1:${(http.address() as AddressInfo).port}` };
}

test('a file moves on to the next host when one refuses, is down, or changes it', async (t) => {
  const me = fromSecret(person().secret);
  const [fussy, changes, good, spare, unused] = [await server(t, { onlyPeople: ['a'.repeat(64)] }), await meddler(t), await server(t), await server(t), await server(t)];
  const down = { http: 'http://127.0.0.1:9' };
  const file = await upload(photo(1), 'A test', [fussy, down, changes, good, spare, unused].map((s) => at(s)), me.sign, 2);
  assert.deepEqual([file.url, ...file.spares].map((u) => new URL(u).origin), [good.http, spare.http], 'two good copies, in order');
  assert.equal(unused.store.bytesUsed(), 0, 'and no more than were asked for');
  await assert.rejects(upload(photo(2), '', [at(fussy)], me.sign), /invited people/, 'the reason is passed on');
  await assert.rejects(upload(photo(2), '', [at(changes)], me.sign), /changed the file/);
  await assert.rejects(upload(photo(2), '', [at(good, 10)], me.sign), /too big/);
});

test('deleting erases every copy, and only for the owner', async (t) => {
  const [me, stranger] = [person(), person()];
  const [one, two] = [await server(t), await server(t)];
  const both = [at(one), at(two)];
  const { sign } = fromSecret(me.secret);
  const cover = await upload(photo(3), '', both, sign), movie = await upload({ ...photo(4), type: 'video/mp4' }, '', both, sign);
  const clip = me.sign(22, 'Hi', [toTag({ ...movie, covers: [cover.url, ...cover.spares], seconds: 2 })]);
  const used = () => [one.store.bytesUsed(), two.store.bytesUsed()];
  assert.ok(used().every((n) => n > 6000));
  await erase(attachmentsOf(clip), fromSecret(stranger.secret).sign);
  assert.ok(used().every((n) => n > 6000), 'a stranger can’t erase them');
  assert.deepEqual(await erase(attachmentsOf(clip), sign), { copies: 4, erased: 4 });
  assert.deepEqual(used(), [0, 0]);
});

test('permission slips read the same to every kind of host', async (t) => {
  const slips: string[] = [];
  const http = createServer((req, res) => { slips.push(req.headers.authorization!.replace('Nostr ', '')); req.resume().on('end', () => res.writeHead(200).end('{}')); });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  t.after(() => http.close());
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`, { sign } = fromSecret(person().secret);
  for (const extra of ['a.example', 'ab.example', 'abc.example']) {
    const file = await upload(photo(5), '', [{ url, max: 1e6 }, { url: `https://${extra}`, max: 1e6 }], sign, 1); // the second is named in the slip but not contacted
    await erase([file], sign);
  }
  assert.equal(slips.length, 6);
  for (const s of slips) {
    assert.ok(/^[A-Za-z0-9]+$/.test(s) && s.length % 4 === 0, 'nothing that differs between the two kinds, and nothing missing');
    assert.equal(JSON.parse(Buffer.from(s, 'base64').toString()).kind, 24242);
  }
});

test('outside hosts are used only when none of your own servers keep files, and never on a practice network', () => {
  const info = (files: boolean) => ({ name: '', files: files ? { url: 'https://mine.example', max: 5 } : null });
  app.servers = ['wss://a.example', 'wss://b.example'];
  assert.deepEqual([whereFilesGo().how, whereFilesGo().copies, whereFilesGo().servers.length], ['free', 3, FREE_HOSTS.length]);
  app.serverInfo.set('wss://b.example', info(true));
  assert.deepEqual(whereFilesGo().servers, [{ url: 'https://mine.example', max: 5 }]);
  app.serverInfo.clear();
  for (const local of ['ws://localhost:4301', 'ws://127.0.0.1:4301', 'ws://192.168.1.5:4300']) {
    app.servers = ['wss://a.example', local];
    assert.deepEqual([whereFilesGo().how, whereFilesGo().servers], ['practice', []], local);
  }
  app.servers = [];
});

test('signing in works with servers that put ERROR: before the reason', async (t) => {
  const me = person(), letter = person().say('For you');
  const relay = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((ok) => relay.once('listening', ok));
  relay.on('connection', (c) => {
    let known = false;
    const say = (...m: unknown[]) => c.send(JSON.stringify(m));
    say('AUTH', 'prove-it');
    c.on('message', (data) => {
      const [type, id] = JSON.parse(String(data));
      if (type === 'AUTH') { known = true; say('OK', id.id, true, ''); }
      else if (type === 'REQ' && id === 'check') say('EOSE', id);
      else if (type === 'REQ' && !known) say('CLOSED', id, 'ERROR: auth-required: requested filter requires authentication');
      else if (type === 'REQ') { say('EVENT', id, letter); say('EOSE', id); }
    });
  });
  const net = new Net();
  net.sign = fromSecret(me.secret).sign;
  t.after(() => { net.use([]); for (const c of relay.clients) c.terminate(); relay.close(); });
  net.use([`ws://127.0.0.1:${(relay.address() as AddressInfo).port}`]);
  const got: string[] = [];
  await net.query([{ kinds: [1059] }], (e) => got.push(e.content), { signIn: true });
  assert.deepEqual(got, ['For you']);
});
