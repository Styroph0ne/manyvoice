import { nsecEncode } from 'nostr-tools/nip19';
import { hexToBytes } from 'nostr-tools/utils';
import { useState } from 'react';
import { app, attempt, cleanHost, cleanServer, copyEverything, FREE_HOSTS, freeHosts, LIST, list, net, notify, setInList, setPrefs, signOut, suggestedServers, useApp, useServers, whereFilesGo, type Prefs } from './app-state.ts';
import type { Saved } from './account.ts';
import { connection } from './App.tsx';
import { count, Icon, Name, Page, Tile, useBusy } from './ui.tsx';

const shown = (url: string) => url.replace(/^(wss?|https?):\/\//, '');

const WHERE = {
  own: 'Your own servers keep your photos and video. The free hosts below are only used if none of your servers do.',
  free: 'None of your servers keep photos and video, so each file goes to up to 3 of these free hosts. Other people run them. They can see your internet address, and could delete files.',
  practice: 'You’re on a practice network, so nothing is ever sent to these outside hosts.',
};
function FileHosts() {
  const [address, setAddress] = useState('');
  const hosts = app.prefs.hosts;
  return <>
    <section className="person"><h2><Tile icon="photo" tone="green" />Photos and video</h2><p>{WHERE[whereFilesGo().how]}</p>
      {FREE_HOSTS.some((h) => !hosts.includes(h.url)) && <button className="plain" onClick={() => setPrefs({ hosts: [...new Set([...hosts, ...FREE_HOSTS.map((h) => h.url)])] })}>Put back the usual hosts</button>}</section>
    {freeHosts().map((h) => <div className="line item" key={h.url}><span><b>{shown(h.url)}</b><span className="quiet">Files up to {Math.floor(h.max / 1048576)} MB</span></span>
      <button className="plain push" aria-label={`Remove ${shown(h.url)}`} onClick={() => setPrefs({ hosts: hosts.filter((u) => u !== h.url) })}>Remove</button></div>)}
    <form className="row pad" onSubmit={(e) => { e.preventDefault(); attempt(async () => {
      const clean = cleanHost(address);
      if (hosts.includes(clean)) throw new Error('You already use that host.');
      setPrefs({ hosts: [...hosts, clean] });
      setAddress('');
    }); }}>
      <input id="host-address" className="grow" aria-label="Address of a photo and video host" placeholder="files.example.org" value={address} onChange={(e) => setAddress(e.target.value)} />
      <button className="primary" disabled={!address.trim()}>Add host</button>
    </form>
  </>;
}

export function ServersPage() {
  useApp();
  const [address, setAddress] = useState('');
  const [busy, run] = useBusy();
  const add = (url: string) => attempt(async () => {
    const clean = cleanServer(url);
    if (app.servers.includes(clean)) throw new Error('You already use that server.');
    await useServers([...app.servers, clean]);
    setAddress('');
  });
  const suggestions = suggestedServers();
  return (
    <Page title="Servers" back>
      <section className="person">
        <p>Your posts are copied to every server here. If some are blocked or shut down, the rest keep you connected. Pick servers run by different people in different countries.</p>
        <p><b>{connection().text}</b></p>
      </section>
      {app.servers.map((url) => {
        const l = net.links.get(url), info = app.serverInfo.get(url), waiting = net.owed.get(url)?.length ?? 0;
        return (
          <div className="line item" key={url}>
            <span className={`dot ${l?.state ?? 'off'}`} aria-hidden="true"><Icon name="server" size={24} filled /></span>
            <span><b>{info?.name || shown(url)}</b><span className="quiet clip">{info?.name ? `${shown(url)}. ` : ''}{l?.state === 'on' ? `Working${l.ms !== null ? `, answers in ${l.ms} ms` : ''}${info?.files ? '. Keeps photos and video' : ''}` : l?.state === 'connecting' ? 'Connecting…' : `Can’t be reached. We’ll keep trying${waiting ? `, and send the ${waiting} ${waiting === 1 ? 'thing' : 'things'} it missed` : ''}.`}</span></span>
            <button className="plain" disabled={app.servers.length === 1} onClick={() => { if (confirm(`Stop using ${shown(url)}? Posts already there may stay there.`)) attempt(() => useServers(app.servers.filter((u) => u !== url))); }}>Remove</button>
          </div>
        );
      })}
      <form className="row pad" onSubmit={(e) => { e.preventDefault(); run(() => add(address)); }}>
        <input id="server-address" className="grow" aria-label="Server address" placeholder="voice.example.org" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button className="primary" disabled={busy || !address.trim()}>Add server</button>
      </form>
      {suggestions.length > 0 && <><h2 className="section">Used by people you follow</h2>{suggestions.map((s) => <div className="line item" key={s.url}><span><b>{shown(s.url)}</b><span className="quiet">{s.people} {s.people === 1 ? 'person' : 'people'}</span></span><button className="plain" onClick={() => add(s.url)}>Add</button></div>)}</>}
      {app.me && <section className="person"><h2><Tile icon="repost" tone="sky" />Fill in the gaps</h2><p>After adding a server, copy your older posts to it.</p>
        <button className="plain" disabled={busy || !net.on.length} onClick={() => run(() => attempt(async () => { const r = await copyEverything(); notify(r.copied ? `Copied ${r.copied} of your ${r.posts} posts and lists.` : 'Every working server already has everything.'); }))}>{busy ? 'Copying…' : 'Copy my posts to every server'}</button></section>}
      <FileHosts />
    </Page>
  );
}

function SecretKey() {
  const [key, setKey] = useState('');
  let saved: Saved | null = null;
  try { saved = JSON.parse(localStorage.getItem('mv.account') ?? 'null'); } catch { /* private window */ }
  if (!saved || saved.how === 'extension') return <p>Your key is kept by your browser’s signing extension.</p>;
  if (saved.how === 'locked') return <p>Your key is locked with your password on this device. To move to another device, use your recovery words.</p>;
  const secret = saved.secret;
  return key
    ? <><p className="mono">{key}</p><button className="plain" onClick={() => setKey('')}>Hide it</button></>
    : <><p>Your account isn’t locked with a password, so anyone using this device can open it.</p><button className="plain" onClick={() => { if (confirm('Anyone who sees this key can take over your account forever. Make sure nobody is watching.')) setKey(nsecEncode(hexToBytes(secret))); }}>Show my secret key</button></>;
}

const CODE = 'https://github.com/Styroph0ne/manyvoice';
export function FiltersPage() {
  useApp();
  const [word, setWord] = useState('');
  const [busy, run] = useBusy();
  const muted = list(LIST.muted);
  const photo = (value: Prefs['photos'], label: string, hint: string) => <label className="check"><input type="radio" name="photos" checked={app.prefs.photos === value} onChange={() => setPrefs({ photos: value })} /><span>{label}<span className="quiet">{hint}</span></span></label>;
  return (
    <Page title="Filters and privacy" back>
      <section className="person"><p>These choices only change what you see. Nobody can remove you from the whole network, and you decide who gets your attention.</p><a className="plain" href="#/algorithm"><Icon name="magic" size={19} />Your algorithm</a></section>
      <section className="person"><h2><Tile icon="photo" tone="green" />Photos and video</h2>
        <p>Loading a picture shows your internet address to whoever hosts it.</p>
        {photo('known', 'Load from people I follow and my servers', 'Others wait until you tap them')}
        {photo('tap', 'Always ask first', 'The most private')}
        {photo('all', 'Load everything', 'The least private')}
        <label className="check switch"><input type="checkbox" checked={app.prefs.clips === 'all'} onChange={(e) => setPrefs({ clips: e.target.checked ? 'all' : 'ask' })} /><span>Play clips from anyone<span className="quiet">Each clip’s host can see your internet address</span></span></label>
        <label className="check switch"><input type="checkbox" checked={app.prefs.hideSensitive} onChange={(e) => setPrefs({ hideSensitive: e.target.checked })} /><span>Cover posts marked as sensitive<span className="quiet">They’re also left out of For you</span></span></label></section>
      <section className="person"><h2><Tile icon="shield" tone="blue" />Spam and bots</h2>
        <p>Checked on your device. Nothing is deleted, you can always look at what was hidden, and people you know are never hidden.</p>
        <label className="check switch"><input type="checkbox" checked={app.prefs.hideSpam} onChange={(e) => setPrefs({ hideSpam: e.target.checked })} /><span>Hide likely spam and scams<span className="quiet">In replies, activity, message requests and feeds</span></span></label>
        <label className="check switch"><input type="checkbox" checked={app.prefs.hideBots} onChange={(e) => setPrefs({ hideBots: e.target.checked })} /><span>Hide automatic accounts in feeds<span className="quiet">You’ll still see the ones you follow</span></span></label>
        {app.prefs.trusted.length > 0 && <div className="row"><span>{count(app.prefs.trusted.length, 'person', 'people')} you said aren’t spam</span><button className="link push" onClick={() => setPrefs({ trusted: [] })}>Clear</button></div>}</section>
      {app.me && <>
        <section className="person"><h2><Tile icon="text" tone="orange" />Muted words</h2>
          {muted.filter((t) => t[0] === 'word').map((t) => <div className="row" key={t[1]}><span>{t[1]}</span><button className="link push" disabled={busy} onClick={() => run(() => attempt(() => setInList(LIST.muted, 'word', t[1], false)))}>Remove</button></div>)}
          <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { if (await attempt(() => setInList(LIST.muted, 'word', word.trim().toLowerCase(), true))) setWord(''); }); }}><input id="mute-word" className="grow" aria-label="Word to mute" placeholder="Hide posts with this word" value={word} onChange={(e) => setWord(e.target.value)} /><button className="plain" disabled={busy || !word.trim()}>Mute</button></form></section>
        <section className="person"><h2><Tile icon="mute" tone="red" />Muted people</h2>
          {muted.filter((t) => t[0] === 'p').map((t) => <div className="row" key={t[1]}><Name id={t[1]} /><button className="link push" disabled={busy} onClick={() => run(() => attempt(() => setInList(LIST.muted, 'p', t[1], false)))}>Unmute</button></div>)}
          {!muted.some((t) => t[0] === 'p') && <p className="quiet">Nobody. Use the menu on a post to mute its author.</p>}
          <p className="hint">Your mute lists are encrypted, so nobody else can see them.</p></section>
        <section className="person"><h2><Tile icon="key" tone="blue" />Your account</h2><SecretKey />
          <button className="plain danger" onClick={() => { if (confirm('Sign out and erase this account from this device? Without your recovery words or secret key you can never get back in.')) signOut().then(() => { location.hash = '#/'; }); }}><Icon name="leave" size={19} />Sign out</button></section>
      </>}
      <section className="person"><h2><Tile icon="globe" tone="green" />About Manyvoice</h2><p>Free software that nobody owns. Anyone can read the code, improve it or run it themselves.</p>
        <div className="row"><a className="plain" href={CODE} target="_blank" rel="noopener noreferrer">See the code</a><a className="plain" href={`${CODE}/issues/new/choose`} target="_blank" rel="noopener noreferrer">Report a problem</a></div></section>
    </Page>
  );
}
