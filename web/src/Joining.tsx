import { npubEncode } from 'nostr-tools/nip19';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { isHex64 } from '../../shared/protocol.ts';
import { endangersChildren } from '../../shared/safety.ts';
import { app, attempt, closeSteps, follows, inList, LIST, needPerson, net, setFollow, store, useApp } from './app-state.ts';
import { openCompose } from './Compose.tsx';
import { botKind, isSpam } from './guard.ts';
import { soundsAdult, warningOf } from './media.ts';
import { useLive } from './Pages.tsx';
import { onManyLists } from './rank.ts';
import { pace, fansOf, isClip, isPost, useLiked } from './taste.ts';
import { Avatar, Empty, Icon, Name, nameOf, Page, Tile, Waiting, type IconName, type Tone } from './ui.tsx';

/** The first thing someone sees after making an account. */
export function Hello() {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
    const leave = (e: KeyboardEvent) => { if (e.key === 'Escape') location.hash = '#/'; };
    addEventListener('keydown', leave);
    return () => removeEventListener('keydown', leave);
  }, []);
  return (
    <main className="hello">
      <div className="confetti" aria-hidden="true">{Array.from({ length: 44 }, (_, i) => <i key={i} className={`k${i % 6}`} style={{ '--x': `${(i * 37) % 100}%`, '--d': `${((i * 53) % 100) / 70}s`, '--t': `${3.2 + ((i * 29) % 100) / 45}s`, '--s': `${((i * 71) % 9) - 4}vw`, '--r': `${((i * 97) % 900) - 450}deg` } as CSSProperties} />)}</div>
      <div className="voice" aria-hidden="true">{[24, 10, 11, 10, 24].map((h, i) => <i key={i} style={{ height: h * 2.4, animationDelay: `${i * 0.11}s` }} />)}</div>
      <h1 ref={title} tabIndex={-1}>You’re in, {nameOf(app.me!.id)}</h1>
      <p>Your voice, on many servers, owned by nobody but you.</p>
      <div className="next">
        <a className="primary" href="#/people">Find people to follow</a>
        <a className="later" href="#/">Look around first</a>
      </div>
    </main>
  );
}

const ENOUGH = 3;
/** A few first things to do, shown on Home until they're done or closed. */
export function FirstSteps() {
  if (!app.me || !app.steps) return null;
  const me = app.me.id, following = Math.min(ENOUGH, follows().length);
  const steps: { icon: IconName; tone: Tone; label: string; done: boolean; href?: string; press?: () => void }[] = [
    { icon: 'check', tone: 'green', label: 'Create your account', done: true },
    { icon: 'users', tone: 'blue', label: following ? `Follow a few people (${following} of ${ENOUGH})` : 'Follow a few people', done: following >= ENOUGH, href: '#/people' },
    { icon: 'photo', tone: 'violet', label: 'Add a photo of you, or of anything', done: !!store.profile(me)?.picture, href: `#/person/${npubEncode(me)}/edit` },
    { icon: 'write', tone: 'orange', label: 'Say hello', done: store.list((e) => e.pubkey === me && isPost(e)).length > 0, press: () => openCompose({ text: 'Hello! I’m new here. #introductions' }) },
  ];
  const all = steps.every((s) => s.done);
  return (
    <section className="first-steps" aria-label="Getting started">
      <header><h2>{all ? 'You’re all set' : `Welcome, ${nameOf(me)}`}</h2><button className="icon" aria-label="Close getting started" onClick={closeSteps}><Icon name="close" size={20} /></button></header>
      <p className="quiet">{all ? 'That’s everything. This place is yours now.' : 'Nobody owns this place. Make it yours.'}</p>
      {steps.map((s) => {
        const inside = <><Tile icon={s.done ? 'check' : s.icon} tone={s.done ? 'green' : s.tone} size={34} /><span>{s.label}{s.done && <span className="hidden"> (done)</span>}</span>{!s.done && <Icon name="right" size={18} />}</>;
        return s.done ? <div className="line done" key={s.icon}>{inside}</div> : s.href ? <a className="line" key={s.icon} href={s.href}>{inside}</a> : <button className="line" key={s.icon} onClick={s.press}>{inside}</button>;
      })}
      {all && <button className="primary" onClick={closeSteps}>Close</button>}
    </section>
  );
}

/** How many of the sampled follow lists each person is on. */
let listed = new Map<string, number>();
/** Looks at who well-liked people follow. The newest lists on a server would be easier to get, but those are mostly bots promoting each other. */
async function sampleLists() {
  const lists = new Map<string, string[]>();
  const seeds = suggestions(new Set(), true).slice(0, 14).map((p) => p.id);
  if (seeds.length < MIN_LISTS) return;
  // Lists can be long, so they're asked for a few at a time.
  for (let n = 0; n < seeds.length; n += 4) await net.query([{ kinds: [3], authors: seeds.slice(n, n + 4) }], (e) => { lists.set(e.pubkey, e.tags.slice(0, 1500).filter((x) => x[0] === 'p' && isHex64(x[1])).map((x) => x[1])); }, { limit: 6000, only: net.on.slice(0, 2).map((l) => l.url) });
  listed = onManyLists([...lists.values()], MIN_LISTS);
  [...listed].sort((x, y) => y[1] - x[1]).slice(0, 60).forEach(([p]) => needPerson(p));
  store.touch();
}
const MIN_LISTS = 3;

/** People others follow, and people whose posts were enjoyed lately. Accounts run by software and anything unsafe or adult are left out. */
function suggestions(skip: Set<string>, nameless = false) {
  const people = new Map<string, Set<string>>();
  const adult = new Set<string>();
  for (const e of store.list((x) => (isPost(x) || isClip(x)) && !skip.has(x.pubkey))) {
    if (warningOf(e) !== null) adult.add(e.pubkey);
    if (isSpam(e)) continue;
    const fans = people.get(e.pubkey) ?? new Set();
    for (const f of fansOf(e.id)) if (f !== e.pubkey) fans.add(f);
    people.set(e.pubkey, fans);
  }
  for (const id of listed.keys()) if (!skip.has(id) && !people.has(id)) people.set(id, new Set());
  return [...people].flatMap(([id, fans]) => {
    const p = store.profile(id), words = `${p?.name ?? ''} ${p?.about ?? ''}`;
    const lists = listed.get(id) ?? 0;
    if ((!p?.name && !nameless) || !(fans.size || lists) || adult.has(id) || botKind(id) || inList(LIST.muted, 'p', id) || soundsAdult(words) || endangersChildren(words)) return [];
    return [{ id, about: p?.about ?? '', why: lists ? 'Followed by many people here' : `${fans.size === 1 ? '1 person' : `${fans.size} people`} liked or answered their posts`, score: Math.log2(1 + fans.size) + (lists ? Math.log2(lists) : 0) + (p?.about ? 0.7 : 0) + (p?.picture ? 0.7 : 0) }];
  }).sort((a, b) => b.score - a.score).slice(0, 30);
}

export function PeoplePage() {
  useApp();
  useLiked();
  const ready = useLive([{ kinds: [1, 20], limit: 40 }]);
  const online = net.on.length > 0;
  // Once someone is listed they stay where they are, so a row never moves away from under a finger.
  const rows = useRef<ReturnType<typeof suggestions>>([]);
  const settled = ready && online; // what others liked keeps arriving, and is added underneath
  useEffect(() => { // looks again until there are enough well-liked people to start from
    if (!settled) return;
    let busy = false;
    const look = async () => { if (busy || listed.size || pace.slow) return; busy = true; try { await sampleLists(); } finally { busy = false; } };
    const timers = [0, 3000, 7000, 12000, 20000].map((wait) => setTimeout(() => { look().catch(() => {}); }, wait));
    return () => timers.forEach(clearTimeout);
  }, [settled]);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => { if (!settled) return; const timer = setTimeout(() => setQuiet(true), pace.slow ? 30000 : 15000); return () => clearTimeout(timer); }, [settled]); // names arrive a little after posts
  if (settled && rows.current.length < 30) {
    const skip = new Set([...rows.current.map((p) => p.id), ...follows(), app.me?.id ?? '']);
    rows.current = [...rows.current, ...suggestions(skip)].slice(0, 30);
  }
  const [busy, setBusy] = useState<string[]>([]);
  const mine = follows(), n = mine.length;
  const press = async (id: string, on: boolean) => { if (!app.me) { location.hash = '#/welcome'; return; } setBusy((b) => [...b, id]); await attempt(() => setFollow(id, on)); setBusy((b) => b.filter((x) => x !== id)); };
  useEffect(() => { const authors = new Set(store.list((e) => isPost(e) && fansOf(e.id).size > 0).slice(0, 400).map((e) => e.pubkey)); authors.forEach(nameOf); }, [settled, Math.floor(store.posts.size / 10)]); // asks for profiles that are missing
  return (
    <Page title="Find people" back action={<a className={n ? 'primary' : 'plain'} href="#/">{n ? 'Done' : 'Skip'}</a>}>
      <p className="quiet pad">People others here follow and enjoy. {n ? `You follow ${n}.` : 'Following a few fills your feed.'}</p>
      {rows.current.map((p) => {
        const on = mine.includes(p.id);
        return (
          <div className="line item" key={p.id}>
            <Avatar id={p.id} size={52} />
            <span><Name id={p.id} /><span className="quiet clip">{p.about || p.why}</span></span>
            <button className={on ? 'plain' : 'primary'} aria-pressed={on} aria-label={`${on ? 'Unfollow' : 'Follow'} ${nameOf(p.id)}`} disabled={busy.includes(p.id)} onClick={() => press(p.id, !on)}>{on ? <><Icon name="check" size={18} />Following</> : 'Follow'}</button>
          </div>
        );
      })}
      {!rows.current.length && (quiet ? <Empty icon="users" title="Nobody to suggest yet"><p>Your servers are quiet right now. Try Search, or look at what everyone is saying.</p><a className="primary" href="#/">Go home</a></Empty> : <>{!online && ready && <p className="card">Still reaching your servers. This can take a while on a slow connection.</p>}<Waiting rows /></>)}
    </Page>
  );
}
