import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Crowd, destination, judge, postsLikeABot, readText, scamWords, type Clues } from '../../shared/spam.ts';

// Shapes seen on real servers, with made-up wording and addresses.

const clues = (text: string, more: Partial<Clues> = {}): Clues => ({ ...readText(text), copies: 0, sharing: 0, answer: true, named: true, mentions: 1, bot: false, ...more });
const isSpam = (text: string, more: Partial<Clues> = {}) => judge(clues(text, more)).score >= 1;

test('scams are recognized by what they promise', () => {
  for (const text of [
    '🎅🚀 SPRING GAME: WIN ETH! 🚀 AI scan = ticket to FREE ETH airdrop! 💰 https://happy.example.cc/?ref=ab12 ⏳ Ends soon!',
    'Wallet checked. Claim your 500 USDT reward at https://claims.example.xyz/x',
    'Huge giveaway!! Double your bitcoin today, message me on Telegram',
    'I lost everything, but an expert recovered my stolen crypto in two days. Whatsapp +1 555 0100',
    'ＦＲＥＥ ＥＴＨ airdrop for you https://a.example.io/z', // odd letters used to dodge filters
  ]) assert.equal(isSpam(text), true, text);
});

test('ordinary posts are left alone, including ones about money, scams and politics', () => {
  for (const text of [
    'Bitcoin fell 4% today. Good summary: https://news.example.org/markets/today',
    'Careful, there’s a fake ETH airdrop going around, it’s a scam. This is what it looks like: https://blog.example.org/fake-airdrop',
    'I won free tickets to the match!!! 🎉🎉🎉',
    'The government closed three newspapers this week. Read and share: https://paper.example.org/closed',
    'We’re giving away 40 tomato plants on Saturday, come by. https://garden.example.org',
    'Which wallet do you use? I’m looking for something simple.',
    'My free time is money, honestly',
    'Happy birthday! I hope you have a wonderful day with your family',
  ]) assert.equal(isSpam(text), false, text);
  assert.equal(scamWords('How do airdrops of free tokens work?'), 0, 'no link and no contact, so nothing to fall for');
  assert.equal(isSpam('Here’s a good explanation https://wiki.example.org/tides', { named: false }), false, 'one link from someone without a profile isn’t enough');
});

test('one message from many accounts stands out, even when they change the link and a few words', () => {
  const crowd = new Crowd();
  const say = (i: number) => `Second round: what can be undone gets tried, what can't gets thought through first, note ${i} https://pages.example.net/x?ref=${i}`;
  for (let i = 0; i < 10; i++) crowd.add(`p${i}`, `person${i}`, say(i));
  assert.equal(crowd.copies('p0', 'person0'), 9);
  assert.equal(crowd.sharing('p0', 'person0'), 9, 'the page is the same once the sharer’s code is taken off');
  assert.equal(isSpam(say(0), { copies: 9, sharing: 9 }), true);
  for (const id of ['own', 'own2']) crowd.add(id, 'writer', 'A slow morning by the canal, and the first tram of the day rattling past my window https://photos.example.org/canal');
  assert.equal(crowd.copies('own', 'writer'), 0, 'repeating yourself isn’t a crowd');
  const shown = new Set<number | string>();
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => crowd.alreadyShown(`p${i}`, `person${i}`, shown)), [false, ...Array(9).fill(true)], 'a feed shows it once');
  assert.equal(crowd.alreadyShown('own', 'writer', shown), false, 'and other posts aren’t affected');
});

test('hashtag walls and accounts that keep pushing one page are noticed', () => {
  assert.equal(isSpam('#NEWS #TRAVEL #PARIS deals.example.com/advanced-search #HOTEL #CHEAP #FLIGHTS #SUMMER', { answer: false }), true);
  assert.equal(isSpam('Morning light on the canal #photo #film #water #light #slow #quiet #35mm https://img.example.org/a.jpg', { answer: false }), false, 'a photo with many hashtags');
  assert.equal(isSpam('Untitled painting, oxide green #painting #abstract #collage #art #artist #studio https://cdn.example.app/img/plain/abc@jpeg', { answer: false }), false, 'an artist');
  assert.equal(isSpam('水滴をまとった白い彼岸花です。今年の九月 #写真 #花 #彼岸花 #秋 #日本 https://photos.example.org/42', { answer: false }), false, 'a photographer writing in Japanese');
  assert.equal(isSpam('Our town meeting is on Friday at six, all are welcome #town #meeting https://town.example.org/friday', { answer: false }), false);
  const crowd = new Crowd();
  for (let i = 0; i < 6; i++) { crowd.add(`s${i}`, 'seller', `Look at number ${i} https://shop.example.com/sale?ref=${i}`); crowd.add(`b${i}`, 'blogger', `New post https://blog.example.org/${i}`); }
  assert.deepEqual([crowd.pushes('s0', 'seller'), crowd.pushes('b0', 'blogger')], [6, 1], 'a blogger links to a new page each time');
});

test('checking one post doesn’t change what’s found in the next', () => {
  const page = 'https://a.example.org/one';
  for (let i = 0; i < 3; i++) { readText(`A long first post before the link, with quite a few words in it ${page}`); assert.equal(destination(page), 'a.example.org/one'); }
});

test('a template filled in differently each time is noticed as one', () => {
  const crowd = new Crowd(), subjects = ['tides', 'orchards', 'compasses', 'lanterns', 'violins', 'harvests', 'glaciers', 'beehives', 'kites', 'anvils', 'maps', 'looms'];
  subjects.forEach((s, i) => crowd.add(`t${i}`, `u${i}`, `Edition ${i} by the North Star Foundation, a study of ${s} and what ${s} teach every one of us about ${subjects[(i * 5 + 3) % 12]} in winter`));
  crowd.add('real', 'sam', 'We walked to the North pier and back, and I have never been so glad to see a kettle in my life');
  assert.equal(crowd.isTemplate('t0', 'u0'), true);
  assert.equal(crowd.isTemplate('real', 'sam'), false);
});

test('popular links and shared wishes don’t count as a flood', () => {
  assert.notEqual(destination('https://www.youtube.example/watch?v=aaa&si=1'), destination('https://youtube.example/watch?v=bbb'), 'two videos on one site');
  assert.equal(destination('https://www.youtube.example/watch?v=aaa&si=1'), destination('https://youtube.example/watch?v=aaa&utm_source=x'), 'one video, shared twice');
  assert.equal(destination('Look https://img.example.org/cat.jpg'), '', 'a photo isn’t a page');
  assert.equal(destination('wallet found! drain.example.sh #crypto'), 'drain.example.sh', 'an address without https://');
  for (const text of ['See you tomorrow.Come early', 'I like tea, e.g. green, i.e. sencha', 'It cost 3.50 and/or 4.00', 'Sorry.No idea']) assert.equal(destination(text), '', text);
  assert.equal(isSpam('This explains it well https://paper.example.org/closed', { sharing: 50 }), false, 'fifty people sharing one article');
  assert.equal(isSpam('Happy new year to you and your family', { copies: 50 }), false);
  assert.equal(isSpam('Have a look https://x.example.org/a', { sharing: 5, named: false }), true, 'but the same link in replies from accounts with no profile is');
});

test('machines are told apart from talkative people', () => {
  const T = 1_800_000_000;
  assert.equal(postsLikeABot(Array.from({ length: 24 }, (_, i) => T + i * 300)), true, 'every five minutes for two hours');
  assert.equal(postsLikeABot(Array.from({ length: 10 }, (_, i) => T + i * 3600)), true, 'every hour, on the hour');
  assert.equal(postsLikeABot([0, 2, 5, 9, 11, 30, 44, 52, 60].map((m) => T + m * 60)), false, 'a lively hour at a football match');
  assert.equal(postsLikeABot([0, 3, 4, 9, 26, 27, 31, 50, 52, 75].map((h) => T + h * 3600)), false, 'a few posts a day');
});

test('memory stays small during a long flood, and checking stays fast', () => {
  const crowd = new Crowd(500);
  const began = performance.now();
  for (let i = 0; i < 5000; i++) crowd.add(`i${i}`, `a${i}`, `Number ${i} is a message about ${['rain', 'trams', 'bread', 'music'][i % 4]} and how the week went for word${'abcdefghij'[i % 10]} https://e.example/${i}`);
  assert.ok(performance.now() - began < 3000);
  assert.ok((crowd as any).prints.size <= 500 && (crowd as any).pages.size <= 500);
  assert.equal(readText('a'.repeat(100000)).scam, 0);
  for (const slow of ['a-', 'a.', 'a-b.', 'www', '#a', '1.']) assert.equal(readText(slow.repeat(50000)).scam, 0);
  assert.equal(readText(`free ${'your '.repeat(20000)}`).scam, 0);
  assert.equal(readText(`https://a.example/b recover ${'lost '.repeat(20000)}`).scam, 0);
  assert.ok(performance.now() - began < 5000, 'text made to be slow doesn’t make it hang');
});
