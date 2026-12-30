import { Fragment } from 'react';
import type { NostrEvent } from '../../shared/protocol.ts';
import { app, notify, setPrefs, store, useApp, type Prefs } from './app-state.ts';
import { leaning, SIGNALS, type Signal, type Why } from './rank.ts';
import { forgetTaste, forgetTopic, reacted, reasons, taste } from './taste.ts';
import { Dialog, Icon, Name, nameOf, Page, Tile } from './ui.tsx';

export function whyText({ signal, detail }: Why, e: NostrEvent): string {
  switch (signal) {
    case 'topics': return `You enjoy ${detail}`;
    case 'author': return `You’ve enjoyed ${nameOf(e.pubkey)} before`;
    case 'twins': return 'People with similar taste liked it';
    case 'friends': return `${detail.split(',').map(nameOf).join(', ')} liked it`;
    case 'popular': return 'Popular right now';
    case 'follow': return `You follow ${nameOf(e.pubkey)}`;
    case 'new': return 'A creator you haven’t met yet';
    default: return 'It’s new';
  }
}

let asking: NostrEvent | null = null;
export function openWhy(e: NostrEvent) { asking = e; store.touch(); }
export function WhyDialog() {
  useApp();
  const e = asking;
  if (!e) return null;
  const close = () => { asking = null; store.touch(); };
  const why = reasons.get(e.id)?.why ?? [];
  return (
    <Dialog title="Why you’re seeing this" close={close}>
      <div className="stack">
        {why.length ? <ul className="reasons">{why.map((w) => <li key={w.signal}>{whyText(w, e)}</li>)}</ul> : <p>It’s recent, and there isn’t much to go on yet. This improves as you use it.</p>}
        <p className="hint">This was worked out on your device. What it’s learned about you is never sent anywhere.</p>
        <div className="row"><button className="primary" onClick={() => { reacted(e, 'less'); notify('Got it. You’ll see less like this.'); close(); }}>Show less like this</button><a className="plain" href="#/algorithm" onClick={close}>Change your algorithm</a></div>
      </div>
    </Dialog>
  );
}

const MATTERS: Partial<Record<Signal, string>> = { topics: 'Subjects you like', author: 'Creators you’ve enjoyed', twins: 'People with similar taste', friends: 'What people you follow liked', follow: 'Who you follow', popular: 'What’s popular', fresh: 'How new it is', length: 'How long it is' };

export function AlgorithmPage() {
  useApp();
  const now = Date.now() / 1000;
  const learned = (map: typeof taste.topics) => Object.keys(map).map((k) => ({ key: k, lean: leaning(map[k], now) })).filter((t) => Math.abs(t.lean) > 0.12).sort((a, b) => b.lean - a.lean);
  const topics = learned(taste.topics), people = learned(taste.people).filter((p) => p.lean > 0);
  const strongest = Math.max(...taste.weights.slice(1));
  const mix = (value: Prefs['mix'], label: string, hint: string) => <label className="check"><input type="radio" name="mix" checked={app.prefs.mix === value} onChange={() => setPrefs({ mix: value })} /><span>{label}<span className="quiet">{hint}</span></span></label>;
  return (
    <Page title="Your algorithm" back>
      <section className="person"><p>“For you” is chosen on this device, by rules anyone can read. What it learns about you is never sent anywhere, and you can change or erase it here. A server can still see which clips you download from it.</p></section>
      <section className="person"><h2><Tile icon="magic" tone="violet" />What it should show</h2>
        {mix('familiar', 'Mostly what I already like', 'A new creator now and then')}
        {mix('balanced', 'A balance', 'About 1 in 6 from creators you haven’t met')}
        {mix('adventurous', 'Surprise me', 'About 1 in 3 from creators you haven’t met')}
        <label className="check switch"><input id="learning" type="checkbox" checked={app.prefs.learning} onChange={(e) => setPrefs({ learning: e.target.checked })} />Learn from what I watch and like</label></section>
      <section className="person"><h2><Tile icon="heart" tone="pink" />What it’s learned</h2>
        {([['You see more of', topics.filter((t) => t.lean > 0).slice(0, 15)], ['You see less of', topics.filter((t) => t.lean < 0).reverse().slice(0, 15)]] as const).map(([label, some]) => some.length > 0 && <Fragment key={label}><p className="quiet">{label}</p>{some.map((t) => (
          <div className="learned" key={t.key}><span>{t.key}</span><span className={t.lean < 0 ? 'bar no' : 'bar'} aria-hidden="true"><i style={{ width: `${Math.abs(t.lean) * 100}%` }} /></span>
            <button className="icon" aria-label={`Forget ${t.key}`} onClick={() => forgetTopic(t.key)}><Icon name="close" size={18} /></button></div>
        ))}</Fragment>)}
        {!topics.length && <p className="quiet">Nothing yet. Watch some clips and it’ll start to learn.</p>}
        {people.length > 0 && <p className="quiet">Creators you’ve enjoyed: {people.slice(0, 6).map((p, i) => <span key={p.key}>{i > 0 && ', '}<Name id={p.key} /></span>)}</p>}</section>
      <section className="person"><h2><Tile icon="filter" tone="blue" />What matters most to you</h2><p className="quiet">These start the same for everyone and shift as it learns what predicts your choices.</p>
        {SIGNALS.map((s, i) => ({ s, w: taste.weights[i] })).filter(({ s }) => MATTERS[s]).sort((a, b) => b.w - a.w).map(({ s, w }) => <div className="learned" key={s}><span>{MATTERS[s]}</span><span className="bar"><i style={{ width: `${Math.max(2, (w / strongest) * 100)}%` }} /></span></div>)}</section>
      <section className="person"><button className="plain danger" onClick={() => { if (confirm('Erase everything the algorithm has learned about you? You’ll start fresh.')) { forgetTaste(); notify('Erased. It’ll start learning again.'); } }}><Icon name="trash" size={19} />Erase what it’s learned</button></section>
    </Page>
  );
}
