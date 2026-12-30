// Starts a small practice network on this computer: three separate servers with sample people and posts.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateSecretKey } from 'nostr-tools/pure';
import type { NostrEvent } from '../shared/protocol.ts';
import { defaults } from '../server/src/config.ts';
import { startServer } from '../server/src/server.ts';
import { fromSecret } from '../web/src/account.ts';
import { toTag, upload } from '../web/src/media.ts';

// DEMO_PORT and DEMO_DATA run a second practice network beside the first one.
const firstPort = Number(process.env.DEMO_PORT ?? 4301);
const data = process.env.DEMO_DATA ?? resolve(import.meta.dirname, 'data');
const ports = [firstPort, firstPort + 1, firstPort + 2];
const names = ['River', 'Hill', 'Harbor'];
const ws = (p: number) => `ws://localhost:${p}`;
const files = ports.map((p) => ({ url: `http://localhost:${p}`, max: 1e8 }));
const picture = (path: string, type: string) => new Blob([new Uint8Array(readFileSync(join(import.meta.dirname, path)))], { type });
const only = process.argv.slice(2).map(Number).filter((n) => ports.includes(n));
const running = await Promise.all(ports.flatMap((port, i) => (only.length && !only.includes(port) ? [] : [startServer({
  ...defaults, port, host: '127.0.0.1', name: `${names[i]} (demo)`, description: 'A practice server on this computer.', dataDir: resolve(data, names[i].toLowerCase()),
  suggestedServers: ports.filter((p) => p !== port).map(ws), postsPerMinute: 600,
})])));

if (!only.length && !running[0].store.find({ kinds: [1], limit: 1 }).length) await addSamples();
if (!only.length && !running[0].store.find({ kinds: [22], limit: 1 }).length) await addClips();
if (!only.length && !running[0].store.find({ kinds: [1], search: 'Harbor weather', limit: 1 }).length) await addNoise();
console.log(`Practice network running. Open http://localhost:${running[0].port}\nServers: ${running.map((s) => s.port).join(', ')}. Press Ctrl+C to stop.`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, async () => { await Promise.all(running.map((s) => s.stop())); process.exit(0); });

/** Makes a function that creates sample people, whose posts go to every server. */
function cast() {
  const start = Math.floor(Date.now() / 1000);
  const everywhere = (e: NostrEvent) => { for (const s of running) if (s.store.save(e) === 'saved') s.relay.share(e); return e; };
  return (name: string, about: string) => {
    const me = fromSecret(generateSecretKey());
    const post = async (kind: number, content: string, minutesAgo: number, tags: string[][] = []) => everywhere(await me.sign({ kind, content, tags, created_at: start - minutesAgo * 60 }));
    return { ...me, post, ready: Promise.all([
      post(0, JSON.stringify({ name, display_name: name, about: `${about} (Sample person)` }), 9000),
      post(10002, '', 9000, ports.map((p) => ['r', ws(p)])), post(10050, '', 9000, ports.map((p) => ['relay', ws(p)])),
    ]) };
  };
}

async function addSamples() {
  const make = cast();
  const amara = make('Amara Osei', 'Reads on the steps of the river library.'), leo = make('Leo Vance', 'Runs a server on an old laptop.'), noor = make('Noor Haddad', 'Walks a long way to sleep in a tent.');
  const ines = make('Inês Duarte', 'Translator. Usually on a bus.'), tomasz = make('Tomasz Wilk', 'Teaching my grandparents the internet.'), kitchen = make('Street Kitchen', 'Night market cooking, one pan at a time.');
  const people = [amara, leo, noor, ines, tomasz, kitchen];
  await Promise.all(people.map((p) => p.ready));
  for (const p of people) await p.post(3, '', 8000, people.filter((q) => q !== p).map((q) => ['p', q.id]));

  const photo = async (who: typeof amara, name: string, width: number, height: number, alt: string) => {
    const a = await upload({ file: picture(`pictures/${name}`, 'image/png'), type: 'image/png', width, height, preview: '' }, alt, files, who.sign);
    return { url: a.url, tag: toTag(a) };
  };
  const [river, lake, market] = await Promise.all([
    photo(amara, 'river.png', 1200, 800, 'A crowd holding signs beside the river, facing a library with lit windows at sunset'),
    photo(noor, 'lake.png', 1200, 800, 'A hiker and an orange tent beside a mountain lake in the morning'),
    photo(kitchen, 'market.png', 800, 1000, 'A cook at a night market stall, steam rising from a pot under a striped awning'),
  ]);
  const library = await amara.post(1, `The council voted at midnight to close the river library. By 6am there were four hundred of us on the steps. We’re not leaving.\n${river.url}`, 12, [river.tag]);
  const laptop = await leo.post(1, 'Set up my own server last night on an old laptop. It’s now carrying posts for 60 people. That’s the whole idea.', 34);
  const tips = await tomasz.post(1, 'Who else is teaching their grandparents to use this? Send tips. #beginners', 51, [['t', 'beginners']]);
  const tent = await noor.post(1, `Three days, no signal, best sleep of my life.\n${lake.url}`, 62, [lake.tag]);
  const dumplings = await kitchen.post(1, `Dumplings the way my aunt makes them. She says the secret is patience. I say it’s the vinegar.\n${market.url}`, 95, [market.tag]);
  const guide = await ines.post(1, 'Translated the setup guide into Portuguese. Corrections very welcome, I did half of it on a bus.', 130);

  const answer = (who: typeof amara, to: NostrEvent, text: string, ago: number) => who.post(1, text, ago, [['e', to.id, '', 'root'], ['p', to.pubkey]]);
  const read = await answer(tomasz, library, 'I learned to read in that building.', 9);
  await answer(ines, library, 'Bringing coffee for fifty. North entrance.', 7);
  await answer(noor, library, 'On my way.', 2);
  await amara.post(1, 'So did I. Third floor, by the window.', 5, [['e', library.id, '', 'root'], ['e', read.id, '', 'reply'], ['p', tomasz.id]]);
  await answer(leo, tips, 'Big text, one server, and let them send the first message themselves.', 40);
  for (const [i, e] of [library, laptop, tips, tent, dumplings, guide].entries()) for (const p of people.slice(i % 3)) if (p.id !== e.pubkey) await p.post(7, '+', 5, [['e', e.id], ['p', e.pubkey], ['k', '1']]);
  for (const p of [leo, ines, tomasz]) await p.post(6, JSON.stringify(library), 6, [['e', library.id], ['p', amara.id]]);

  const channel = (who: typeof amara, name: string, about: string, posting: string) => who.post(40, JSON.stringify({ name, about, picture: '', posting }), 7000);
  const news = await channel(amara, 'Riverside News', 'What’s happening on both sides of the river.', 'owner');
  const cooking = await channel(kitchen, 'Street Kitchen', 'Recipes and tonight’s location.', 'owner');
  const travel = await channel(noor, 'Slow Travel', 'Your quietest photos from anywhere.', 'everyone');
  const club = await channel(leo, 'Open Source Club', 'Meets Thursdays. Bring a laptop you don’t mind breaking.', 'everyone');
  const inChannel = (who: typeof amara, c: NostrEvent, text: string, ago: number, tags: string[][] = []) => who.post(42, text, ago, [['e', c.id, '', 'root'], ...tags]);
  await inChannel(amara, news, `Four hundred people on the library steps this morning. We’ll post updates here all day.\n${river.url}`, 14, [river.tag]);
  await inChannel(amara, news, 'The council has agreed to meet us at 4pm.', 4);
  await inChannel(kitchen, cooking, `Tonight we’re by the east gate until eleven.\n${market.url}`, 80, [market.tag]);
  await inChannel(noor, travel, `Woke up to this.\n${lake.url}`, 60, [lake.tag]);
  await inChannel(ines, travel, 'Where is that? I’m packing.', 44);
  await inChannel(leo, club, 'Meeting moved to Thursday at 7.', 180);
}

/** A made-up scam flood and an automatic account, to see how the app handles them. */
async function addNoise() {
  const make = cast();
  const [post] = running[0].store.find({ kinds: [1], search: 'council voted at midnight', limit: 1 });
  if (post) for (let i = 0; i < 6; i++) {
    const who = make(`Prize Desk ${i + 1}`, 'Claims open today.');
    await who.ready;
    await who.post(1, `🎁❄️ WINTER GAME: WIN ETH! ❄️🎁 Your wallet is a ticket to the FREE ETH airdrop 🚀 https://prizes.example/?ref=${i}k${i * 7} ⏳ Ends soon!`, 11 - i, [['e', post.id, '', 'root'], ['p', post.pubkey]]);
  }
  const weather = make('Harbor Weather', 'Tides and wind, every hour. Run by software.');
  await weather.ready;
  await weather.post(0, JSON.stringify({ name: 'Harbor Weather', about: 'Tides and wind, every hour. Run by software. (Sample account)', bot: true }), 8999);
  for (let i = 0; i < 12; i++) await weather.post(1, `Harbor weather: wind ${8 + ((i * 5) % 11)} km/h, ${i % 2 ? 'low tide' : 'high tide'} in ${1 + (i % 5)} hours.`, 20 + i * 60);
}

/** Short sample clips. Each fan likes certain subjects, so the algorithm has something to learn from. */
async function addClips() {
  const make = cast();
  const makers = {
    wok: make('Mei Tan', 'Cooks loudly.'), lake: make('Kofi Mensah', 'Boats, mostly.'), train: make('Oskar Lind', 'Takes the slow train.'),
    plant: make('Priya Raman', 'Balcony garden, big plans.'), deck: make('Dao Nguyen', 'Makes beats after dinner.'), river: make('Riverside Crew', 'Filming what happens by the river.'),
  };
  type Subject = keyof typeof makers;
  const fans = ([['Sofia Reyes', 'wok plant'], ['Jonas Weber', 'train lake'], ['Aisha Karim', 'river deck'], ['Tom Okafor', 'wok river'], ['Lena Fischer', 'plant lake'], ['Mateo Silva', 'deck wok'], ['Yuki Sato', 'train plant'], ['Ada Kowalska', 'river train']] as const).map(([name, likes]) => ({ ...make(name, 'Watches more than they post.'), likes: likes.split(' ') as Subject[] }));
  const everyone = [...Object.values(makers), ...fans];
  await Promise.all(everyone.map((p) => p.ready));
  for (const [i, p] of everyone.entries()) await p.post(3, '', 8000, everyone.filter((q, j) => q !== p && (i + j) % 3 !== 0).map((q) => ['p', q.id]));

  const clips: [Subject, 1 | 2, number, string, string][] = [
    ['wok', 1, 25, 'Dumplings. The trick is not being afraid of them. #cooking #nightmarket', 'cooking nightmarket'], ['wok', 2, 610, 'Noodles at midnight taste better. That’s just science. #cooking #noodles', 'cooking noodles'],
    ['lake', 1, 90, 'No engine, no signal, no plans. #travel #lake', 'travel lake'], ['lake', 2, 1300, 'Stayed out for the stars. Worth the cold hands. #travel #stars', 'travel stars'],
    ['train', 1, 45, 'Four hours to go and I’m not even sorry. #trains #travel', 'trains travel'], ['train', 2, 900, 'Window seat, sunset side. Always check which side. #trains #sunset', 'trains sunset'],
    ['plant', 1, 130, 'Eleven weeks of tomatoes in six seconds. #garden #tomatoes', 'garden tomatoes'], ['plant', 2, 1500, 'It turned to face me. I feel chosen. #garden #sunflower', 'garden sunflower'],
    ['deck', 1, 200, 'Found this record in a box marked “free”. #music #vinyl', 'music vinyl'], ['deck', 2, 740, 'One finger, nine pads. #music #beats', 'music beats'],
    ['river', 1, 15, 'Day two on the library steps. Bring a sign. #news #library', 'news library'], ['river', 2, 500, 'Still here after dark. #news #library', 'news library'],
  ];
  for (const [subject, n, ago, text, tags] of clips) {
    const who = makers[subject];
    const [film, cover] = await Promise.all([upload({ file: picture(`clips/${subject}-${n}.mp4`, 'video/mp4'), type: 'video/mp4', width: 540, height: 960, preview: '' }, '', files, who.sign), upload({ file: picture(`clips/${subject}-${n}.jpg`, 'image/jpeg'), type: 'image/jpeg', width: 540, height: 960, preview: '' }, '', files, who.sign)]);
    const clip = await who.post(22, text, ago, [['title', text.split(' #')[0]], toTag({ ...film, covers: [cover.url, ...cover.spares], seconds: 6 }), ...tags.split(' ').map((t) => ['t', t])]);
    const about = [['E', clip.id, '', who.id], ['K', '22'], ['P', who.id], ['e', clip.id, '', who.id], ['k', '22'], ['p', who.id]];
    const liked = fans.filter((f, i) => f.likes.includes(subject) || (i + n) % 5 === 0);
    for (const f of liked) await f.post(7, '+', Math.floor(ago / 2), [['e', clip.id], ['p', who.id], ['k', '22']]);
    await liked[0].post(1111, { wok: 'I burned mine and I’d do it again.', lake: 'I can hear this.', train: 'Which line is this?', plant: 'Mine never got past week two.', deck: 'Play the other side!', river: 'We’re bringing soup.' }[subject], Math.floor(ago / 3), about);
  }
}
