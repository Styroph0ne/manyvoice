import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { test } from 'node:test';
import { now } from '../../shared/protocol.ts';
import { person, server } from './helpers.ts';

const photo = (size = 5000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7)]);
const hashOf = (b: Buffer) => createHash('sha256').update(b).digest('hex');
type Person = ReturnType<typeof person>;
const slip = (who: Person, action: string, hash: string, extra: string[][] = [], expires = now() + 60) =>
  'Nostr ' + Buffer.from(JSON.stringify(who.sign(24242, action, [['t', action], ['x', hash], ['expiration', String(expires)], ...extra]))).toString('base64url');
const upload = (url: string, body: Buffer, Authorization: string) =>
  fetch(`${url}/upload`, { method: 'PUT', body: new Uint8Array(body), headers: { Authorization } });

test('a photo can be uploaded, viewed in parts and removed by its owner', async (t) => {
  const s = await server(t);
  const [amara, leo] = [person(), person()];
  const file = photo();
  const hash = hashOf(file);
  const first = await upload(s.http, file, slip(amara, 'upload', hash));
  assert.equal(first.status, 201);
  const made = await first.json();
  assert.deepEqual([made.url, made.sha256, made.size, made.type], [`${s.http}/${hash}.jpg`, hash, file.length, 'image/jpeg']);
  assert.equal((await upload(s.http, file, slip(leo, 'upload', hash))).status, 200, 'the same file is only kept once');

  const got = await fetch(made.url);
  assert.equal(hashOf(Buffer.from(await got.arrayBuffer())), hash);
  assert.equal(got.headers.get('access-control-allow-origin'), '*');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  const part = await fetch(made.url, { headers: { Range: 'bytes=0-3' } });
  assert.deepEqual([part.status, part.headers.get('content-range'), (await part.arrayBuffer()).byteLength], [206, `bytes 0-3/${file.length}`, 4]);
  assert.equal((await (await fetch(made.url, { headers: { Range: 'bytes=-10' } })).arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(made.url, { headers: { Range: 'bytes=99999-' } })).status, 416);

  const remove = (who: Person) => fetch(`${s.http}/${hash}`, { method: 'DELETE', headers: { Authorization: slip(who, 'delete', hash) } });
  assert.equal((await remove(person())).status, 404);
  assert.equal((await remove(amara)).status, 204);
  assert.equal((await fetch(made.url)).status, 200, 'still there for the other person who uploaded it');
  assert.equal((await remove(leo)).status, 204);
  assert.equal((await fetch(made.url)).status, 404);
});

test('uploads need a matching, current permission', async (t) => {
  const s = await server(t);
  const amara = person();
  const file = photo();
  const hash = hashOf(file);
  assert.equal((await fetch(`${s.http}/upload`, { method: 'PUT', body: 'x' })).status, 401);
  assert.equal((await upload(s.http, file, slip(amara, 'delete', hash))).status, 401);
  assert.equal((await upload(s.http, file, slip(amara, 'upload', 'a'.repeat(64)))).status, 401);
  assert.equal((await upload(s.http, file, slip(amara, 'upload', hash, [], now() - 5))).status, 401);
  assert.equal((await upload(s.http, file, slip(amara, 'upload', hash, [['server', 'elsewhere.example']]))).status, 401);
  s.store.block('person', amara.id);
  assert.equal((await upload(s.http, file, slip(amara, 'upload', hash))).status, 403);
});

test('the reason for refusing a large file reaches the sender', async (t) => {
  const s = await server(t);
  for (const body of [new Blob([new Uint8Array(8e6)]), new Blob([new Uint8Array(200)])]) {
    const r = await fetch(`${s.http}/upload`, { method: 'PUT', body, headers: { Authorization: 'Nostr x' } });
    assert.deepEqual([r.status, r.headers.get('x-reason')], [401, 'The permission could not be read']);
  }
});

test('web pages, drawings with scripts and oversized files are refused', async (t) => {
  const s = await server(t, { maxFileBytes: 10000 });
  const amara = person();
  for (const text of ['<!doctype html><script>alert(1)</script>', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'MZ this is a program']) {
    const file = Buffer.from(text);
    assert.equal((await upload(s.http, file, slip(amara, 'upload', hashOf(file)))).status, 415);
  }
  const big = photo(20000);
  assert.equal((await upload(s.http, big, slip(amara, 'upload', hashOf(big)))).status, 413);
  s.store.block('file', hashOf(photo(100)));
  assert.equal((await upload(s.http, photo(100), slip(amara, 'upload', hashOf(photo(100))))).status, 403);
});

test('apps can discover what the server offers', async (t) => {
  const s = await server(t, { name: 'River', suggestedServers: ['wss://two.example'] });
  const options = await fetch(`${s.http}/upload`, { method: 'OPTIONS' });
  assert.equal(options.status, 204);
  assert.match(options.headers.get('allow') ?? '', /PUT/);
  assert.match((await fetch(`${s.http}/${'a'.repeat(64)}`, { method: 'OPTIONS' })).headers.get('allow') ?? '', /GET, HEAD/);
  const info = await (await fetch(s.http, { headers: { Accept: 'application/nostr+json' } })).json();
  assert.equal(info.name, 'River');
  assert.ok(info.supported_nips.includes(42));
  assert.deepEqual((await (await fetch(`${s.http}/manyvoice.json`)).json()).servers, ['wss://two.example']);
});

test('the website can not be used to read other files', async (t) => {
  const s = await server(t);
  const raw = (path: string) => new Promise<number>((done, fail) => {
    request({ host: '127.0.0.1', port: s.port, path }, (r) => { r.resume(); done(r.statusCode ?? 0); }).on('error', fail).end();
  });
  for (const path of ['/../package.json', '/..%2f..%2fpackage.json', '/..%5c..%5cpackage.json', '/%2e%2e/%2e%2e/package.json', '/assets/../../../package.json']) {
    assert.equal(await raw(path), 404, path);
  }
  assert.equal(await raw('/%zz'), 400);
});
