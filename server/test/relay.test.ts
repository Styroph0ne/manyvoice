import assert from 'node:assert/strict';
import { test } from 'node:test';
import { now } from '../../shared/protocol.ts';
import { connect, person, server } from './helpers.ts';

test('a post is stored, found and sent live to others', async (t) => {
  const s = await server(t);
  const [writer, reader] = [await connect(t, s.ws), await connect(t, s.ws)];
  const amara = person();
  reader.send('REQ', 'live', { kinds: [1], authors: [amara.id] });
  await reader.until((m) => m[0] === 'EOSE');
  const post = amara.say('Hello from the river');
  assert.deepEqual(await writer.post(post), { ok: true, why: '' });
  assert.deepEqual((await reader.until((m) => m[0] === 'EVENT'))[2], post);
  assert.deepEqual([...(await writer.ask({ ids: [post.id] }))], [post]);
  assert.match((await writer.post(post)).why, /^duplicate:/);
});

test('changed, forged and malformed posts are refused', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const [amara, leo] = [person(), person()];
  const real = amara.say('We are not leaving');
  for (const fake of [{ ...real, content: 'We are leaving' }, { ...real, pubkey: leo.id }, { ...real, sig: leo.say('x').sig }]) {
    assert.match((await c.post(fake)).why, /^invalid:/);
  }
  assert.match((await c.post({ ...real, tags: [[1]] })).why, /^invalid:/);
  assert.match((await c.post(amara.say('from the future', [], now() + 3600))).why, /^invalid:/);
  assert.equal((await c.ask({ kinds: [1] })).length, 0);
});

test('filters follow the protocol rules', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const [amara, leo] = [person(), person()];
  const posts = [amara.say('one', [['t', 'river']], 1000), amara.say('two', [], 2000), leo.say('three', [['t', 'river']], 3000)];
  for (const p of posts) await c.post(p);
  const texts = async (...f: any[]) => (await c.ask(...f)).map((e) => e.content);
  assert.deepEqual(await texts({ kinds: [1] }), ['three', 'two', 'one']);
  assert.deepEqual(await texts({ kinds: [1], limit: 1 }), ['three']);
  assert.deepEqual(await texts({ '#t': ['river'], authors: [amara.id] }), ['one']);
  assert.deepEqual(await texts({ since: 2000, until: 2000 }), ['two']);
  assert.deepEqual(await texts({ authors: [] }), [], 'an empty list matches nothing');
  assert.deepEqual(await texts({ kinds: [1], limit: 0 }), []);
  assert.deepEqual(await texts({ authors: [leo.id] }, { ids: [posts[0].id] }), ['three', 'one'], 'several filters add up');
  assert.deepEqual(await texts({ search: 'THR' }), ['three']);
  assert.deepEqual(await texts({ search: '%' }), [], 'search text is not a pattern');
  assert.match((await c.ask({ authors: ["' OR 1=1 --"] })).closed, /^invalid:/);
});

test('a newer profile replaces the old one', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const amara = person();
  await c.post(amara.sign(0, 'new', [], 2000));
  assert.match((await c.post(amara.sign(0, 'old', [], 1000))).why, /^duplicate:/);
  assert.deepEqual((await c.ask({ kinds: [0], authors: [amara.id] })).map((e) => e.content), ['new']);
  await c.post(amara.sign(30001, 'a', [['d', 'x']]));
  await c.post(amara.sign(30001, 'b', [['d', 'y']]));
  assert.equal((await c.ask({ kinds: [30001] })).length, 2);
});

test('people can delete their own posts, and nobody else’s', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const [amara, leo] = [person(), person()];
  const post = amara.say('Oops');
  await c.post(post);
  await c.post(leo.sign(5, '', [['e', post.id]]));
  assert.equal((await c.ask({ ids: [post.id] })).length, 1);
  await c.post(amara.sign(5, '', [['e', post.id]]));
  assert.equal((await c.ask({ ids: [post.id] })).length, 0);
  assert.match((await c.post(post)).why, /^blocked:/, 'a deleted post can not be put back');
});

test('private messages are only handed to the person they were sent to', async (t) => {
  const s = await server(t);
  const [noor, spy, courier] = [person(), person(), person()];
  const [noorC, spyC, anon] = [await connect(t, s.ws), await connect(t, s.ws), await connect(t, s.ws)];
  const wrap = courier.sign(1059, 'sealed', [['p', noor.id]]);
  await anon.post(wrap);

  assert.match((await anon.ask({ kinds: [1059] })).closed, /^auth-required:/);
  assert.equal((await anon.ask({ ids: [wrap.id] })).length, 0, 'asking by ID gives nothing away');
  assert.equal((await anon.ask({ '#p': [noor.id] })).length, 0);

  const signIn = async (c: typeof noorC, who: typeof noor, relay = s.ws) => {
    await c.ask({ kinds: [1059] });
    const [, challenge] = await c.until((m) => m[0] === 'AUTH');
    const e = who.sign(22242, '', [['relay', relay], ['challenge', challenge]]);
    c.send('AUTH', e);
    return (await c.until((m) => m[0] === 'OK' && m[1] === e.id))[2];
  };
  assert.equal(await signIn(spyC, spy), true);
  assert.equal((await spyC.ask({ kinds: [1059] })).length, 0);
  assert.equal((await spyC.ask({ kinds: [1059], '#p': [noor.id] })).length, 0);
  assert.equal(await signIn(noorC, noor), true);
  assert.deepEqual((await noorC.ask({ kinds: [1059] })).map((e) => e.id), [wrap.id]);

  spyC.send('REQ', 'live', { '#p': [noor.id] });
  await spyC.until((m) => m[0] === 'EOSE' && m[1] === 'live');
  noorC.send('REQ', 'live', { kinds: [1059] });
  const second = courier.sign(1059, 'sealed again', [['p', noor.id]]);
  await anon.post(second);
  await noorC.until((m) => m[0] === 'EVENT' && m[2].id === second.id);
  assert.ok(!spyC.heard.some((m) => m[0] === 'EVENT'), 'nothing leaks through live updates');
});

test('a sign-in made for another server is refused', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const noor = person();
  await c.ask({ kinds: [1059] });
  const [, challenge] = await c.until((m) => m[0] === 'AUTH');
  const e = noor.sign(22242, '', [['relay', 'wss://elsewhere.example'], ['challenge', challenge]]);
  c.send('AUTH', e);
  assert.equal((await c.until((m) => m[0] === 'OK' && m[1] === e.id))[2], false);
});

test('the owner’s rules apply on their server', async (t) => {
  const amara = person();
  const s = await server(t, { blockedWords: ['casino'] });
  const c = await connect(t, s.ws);
  assert.match((await c.post(amara.say('Best CASINO bonus'))).why, /^blocked:/);
  s.store.block('person', amara.id);
  assert.match((await c.post(amara.say('hello'))).why, /^blocked:/);
  s.store.unblock('person', amara.id);
  assert.equal((await c.post(amara.say('hello'))).ok, true);
  const invited = await server(t, { onlyPeople: [person().id] });
  assert.match((await (await connect(t, invited.ws)).post(amara.say('hi'))).why, /^restricted:/);
});

test('floods are slowed, and bad input does not break the server', async (t) => {
  const s = await server(t, { postsPerMinute: 5 });
  const c = await connect(t, s.ws);
  const amara = person();
  const results = [];
  for (let i = 0; i < 8; i++) results.push((await c.post(amara.say(`post ${i}`))).ok);
  assert.deepEqual(results, [true, true, true, true, true, false, false, false]);
  for (const bad of ['{', '[]', '{}', 'null', '["REQ"]', '["REQ","a"]', '["REQ","a",5]', '["EVENT",null]', '["AUTH",{}]', '["CLOSE",{}]']) {
    c.raw(bad);
    if (!bad.includes('CLOSE')) await c.until((m) => ['NOTICE', 'CLOSED', 'OK'].includes(m[0]));
  }
  assert.equal((await c.ask({ kinds: [1] })).length, 5);
});

test('posts that expire disappear', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const amara = person();
  await c.post(amara.say('soon gone', [['expiration', String(now() + 1)]]));
  assert.equal((await c.ask({ kinds: [1] })).length, 1);
  await new Promise((done) => setTimeout(done, 2100));
  assert.equal((await c.ask({ kinds: [1] })).length, 0);
  assert.equal(s.store.dropExpired(), 1);
});

test('channels that put children at risk are refused, and ordinary ones are not', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const amara = person();
  const channel = (name: string, about: string) => c.post(amara.sign(40, JSON.stringify({ name, about })));
  assert.match((await channel('Under 18', 'send pics')).why, /^blocked:/);
  assert.equal((await channel('Teen book club', 'What we are reading')).ok, true);
  assert.match((await c.post(amara.say('teen', [['t', 'nsfw']]))).why, /^blocked:/);
  assert.equal((await c.ask({ kinds: [1, 40] })).length, 1);
});

test('a flood of one message from many accounts is stopped, and ordinary sharing is not', async (t) => {
  const s = await server(t);
  const c = await connect(t, s.ws);
  const flood = (i: number) => `Your friends are already playing, come and collect the winter prize before it ends https://win.example.cc/?ref=${i}`;
  const answers = [];
  for (let i = 0; i < 14; i++) answers.push(await c.post(person().say(flood(i))));
  assert.equal(answers.slice(0, 10).every((a) => a.ok), true, 'the first few can’t be told from people sharing something');
  assert.equal(answers.slice(10).every((a) => /^blocked: many accounts/.test(a.why)), true);
  for (let i = 0; i < 14; i++) assert.equal((await c.post(person().say('Happy new year to you and all of your family from me'))).ok, true, 'wishes have no link');
});

test('owners choose how strict to be about scams', async (t) => {
  const scam = 'Claim your FREE ETH airdrop now https://claims.example.xyz/a';
  for (const [spam, ok] of [['all', false], ['floods', true], ['off', true]] as const) {
    const s = await server(t, { spam });
    const c = await connect(t, s.ws);
    assert.equal((await c.post(person().say(scam))).ok, ok, spam);
    assert.equal((await c.post(person().say('Careful, this airdrop is a scam https://blog.example.org/a'))).ok, true);
  }
});

test('one account can’t flood by using many connections, and nobody can use up its turn', async (t) => {
  const s = await server(t, { postsPerMinutePerPerson: 3, postsPerMinute: 1000 });
  const [a, b] = [await connect(t, s.ws), await connect(t, s.ws)];
  const [amara, leo] = [person(), person()];
  for (let i = 0; i < 6; i++) await b.post({ ...amara.say(`forged ${i}`), sig: leo.say('x').sig });
  for (let i = 0; i < 3; i++) assert.equal((await (i % 2 ? a : b).post(amara.say(`post ${i}`))).ok, true);
  assert.match((await a.post(amara.say('one more'))).why, /^rate-limited:/);
  assert.equal((await a.post(leo.say('hello'))).ok, true, 'others aren’t affected');
});
