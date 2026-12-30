import { useEffect, useState } from 'react';
import { activity, app, attempt, conversations, LIST, list, net, openWith, signOut, useApp } from './app-state.ts';
import { AlgorithmPage, WhyDialog } from './Algorithm.tsx';
import { ChannelPage, ChannelsPage, channelInfo } from './Channels.tsx';
import { ClipsPage } from './Clips.tsx';
import { ComposeDialog, openCompose } from './Compose.tsx';
import { Glide, switchLook, Wallpaper } from './feel.tsx';
import { isSpam } from './guard.ts';
import { Hello, PeoplePage } from './Joining.tsx';
import { ChatPage, MessagesPage } from './Messages.tsx';
import { ActivityPage, HomePage, MediaPage, PersonPage, SavedPage, SearchPage, ThreadPage } from './Pages.tsx';
import { needAccount } from './Post.tsx';
import { FiltersPage, ServersPage } from './Settings.tsx';
import { Badge, Empty, Icon, Logo, nameOf, Page, profileLink, Safe, Tile, useBusy, type IconName, type Tone } from './ui.tsx';
import { WelcomePage } from './Welcome.tsx';

const TOP = ['', 'clips', 'channels', 'media', 'messages', 'activity', 'saved'];
/** Where the person is, how many times they've moved, so tapping the same link again starts it fresh, and which way they went. */
function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const [now, set] = useState(() => ({ route: read(), visit: 0, way: 'fade' }));
  useEffect(() => {
    let place = Number(history.state?.place) || 0;
    history.replaceState({ place }, '');
    const go = () => {
      const seen = history.state?.place as number | undefined, back = seen !== undefined && seen < place;
      place = seen ?? place + 1;
      if (seen === undefined) history.replaceState({ place }, '');
      set((n) => { const route = read(), top = (r: string[]) => TOP.includes(r[0]) && !r[1]; return { route, visit: n.visit + 1, way: route[0] === 'clips' || (top(route) && top(n.route)) ? 'fade' : back || top(route) ? 'back' : 'on' }; });
      scrollTo(0, 0);
    };
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, []);
  return now;
}

export function App() {
  useApp();
  const { route, visit, way } = useRoute();
  const [page, id = ''] = route;
  const screen = () => {
    switch (page) {
      case 'channels': return <ChannelsPage />;
      case 'channel': return <ChannelPage key={id} code={id} />;
      case 'clips': return <ClipsPage key={visit} code={id} />;
      case 'algorithm': return <AlgorithmPage />;
      case 'media': return <MediaPage />;
      case 'messages': return id ? <ChatPage key={id} code={id} /> : <MessagesPage />;
      case 'activity': return <ActivityPage />;
      case 'saved': return <SavedPage />;
      case 'person': return <PersonPage key={id} code={id} edit={route[2] === 'edit'} />;
      case 'people': return <PeoplePage />;
      case 'post': return <ThreadPage key={id} code={id} />;
      case 'servers': return <ServersPage />;
      case 'filters': return <FiltersPage />;
      case 'search': return <SearchPage key={id} text={id} />;
      case 'welcome': return <WelcomePage />;
      default: return <HomePage />;
    }
  };
  if (app.locked?.how === 'locked' && !app.me) return <><Wallpaper /><main className="alone"><Locked id={app.locked.id} /></main></>;
  if (page === 'hello' && app.me) return <Hello />;
  const letters = conversations().filter((c) => c.known).reduce((n, c) => n + c.unread, 0);
  const news = activity().filter((e) => e.created_at > app.seenActivity && !isSpam(e)).length;
  const links: [string, string, IconName, Tone, number?][] = [
    ['', 'Home', 'home', 'blue'], ['clips', 'Clips', 'clips', 'pink'], ['channels', 'Channels', 'channels', 'orange'], ['media', 'Photos and video', 'media', 'green'], ['messages', 'Messages', 'mail', 'sky', letters],
    ['activity', 'Activity', 'bell', 'red', news], ['saved', 'Saved', 'saved', 'violet'], ['person', 'Profile', 'person', 'teal'],
  ];
  const isHere = (key: string) => (key === 'person' ? page === 'person' && !!app.me && location.hash === profileLink(app.me.id) : page === key || (key === 'channels' && page === 'channel'));
  const href = (key: string) => (key === 'person' ? (app.me ? profileLink(app.me.id) : '#/welcome') : `#/${key}`);
  const write = () => needAccount() && openCompose({ clip: page === 'clips' });
  return (
    <div className={page === 'clips' ? 'shell watching' : 'shell'}>
      <Wallpaper />
      <nav className="side" aria-label="Main">
        <Glide />
        <div className="brand"><a href="#/"><Logo />Manyvoice</a><Look /></div>
        {links.map(([key, label, icon, tone, n]) => <a key={key} href={href(key)} aria-current={isHere(key) ? 'page' : undefined}><Tile icon={icon} tone={tone} />{label}{!!n && <b className="count" key={n}>{n}</b>}</a>)}
        {app.me ? <button className="primary wide" onClick={write}><Icon name="write" filled />Write a post</button> : <a className="primary wide" href="#/welcome">Create an account</a>}
      </nav>
      <main id="main"><Safe key={page === 'clips' ? visit : route.join('/')} instead={<Empty title="This page couldn’t be shown"><p>The rest of the app still works.</p><a className="primary" href="#/">Go home</a></Empty>}><div className={`screen ${way}`}>{screen()}</div></Safe></main>
      {page !== 'clips' && <Aside />}
      <nav className="bottom" aria-label="Main">
        <Glide />
        {([['', 'Home', 'home'], ['clips', 'Clips', 'clips']] as [string, string, IconName][]).map(([key, label, icon]) => <a key={key} href={href(key)} aria-current={isHere(key) ? 'page' : undefined}><Icon name={icon} size={25} filled={isHere(key)} />{label}</a>)}
        <button className="make" onClick={write}><span><Icon name="write" size={24} filled /></span><span className="hidden">Create</span></button>
        <a href="#/channels" aria-current={isHere('channels') ? 'page' : undefined}><Icon name="channels" size={25} filled={isHere('channels')} />Channels</a>
        <a href="#/messages" aria-current={page === 'messages' ? 'page' : undefined}><Icon name="mail" size={25} filled={page === 'messages'} />Messages{!!letters && <b className="count" key={letters}>{letters}</b>}</a>
      </nav>
      <ComposeDialog />
      <WhyDialog />
      <div className="notice" role="status">{app.notice && <span key={app.notice}>{app.notice}</span>}</div>
    </div>
  );
}

export function Look() {
  const dark = app.prefs.look === 'dark';
  return <button className="icon look" aria-label={dark ? 'Use the light look' : 'Use the dark look'} title={dark ? 'Light look' : 'Dark look'} onClick={(e) => switchLook(e.currentTarget)}><span key={app.prefs.look}><Icon name={dark ? 'sun' : 'moon'} size={24} filled /></span></button>;
}

export function Search() {
  const [text, setText] = useState('');
  return (
    <form role="search" className="search" onSubmit={(e) => { e.preventDefault(); if (text.trim()) location.hash = `#/search/${encodeURIComponent(text.trim())}`; }}>
      <Icon name="search" size={20} /><input id="search" type="search" aria-label="Search" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} />
    </form>
  );
}

export function connection() {
  const total = app.servers.length, on = net.on.length, off = [...net.links.values()].filter((l) => l.state === 'off').length;
  if (on === total && total) return { title: 'You’re connected', text: total === 1 ? 'Your server is working. Adding more makes you harder to cut off.' : `All ${total} of your servers are working.` };
  if (!on) return off === total && total ? { title: 'You’re offline', text: 'None of your servers can be reached. You can still read what’s saved here, and we’ll keep trying.' } : { title: 'Connecting…', text: 'Reaching your servers.' };
  return { title: 'You’re connected', text: `${on} of your ${total} servers ${on === 1 ? 'is' : 'are'} working. ${off ? `${off === 1 ? 'One' : off} can’t be reached where you are, so we’re using the rest.` : ''}` };
}

function Aside() {
  const mine = list(LIST.channels).filter((t) => t[0] === 'e').slice(0, 5).map((t) => ({ id: t[1], ...channelInfo(t[1]) }));
  const c = connection();
  return (
    <aside>
      <Search />
      {mine.length > 0 && <section className="box"><h2>Your channels</h2>{mine.map((ch) => <a className="line" key={ch.id} href={`#/channel/${ch.id}`}><Badge square size={42} seed={ch.id} name={ch.name} /><span><b>{ch.name}</b><span className="quiet clip">{ch.about}</span></span></a>)}</section>}
      <section className="box"><h2><Tile icon="globe" tone={net.on.length ? 'green' : 'grey'} size={28} />{c.title}</h2><p>{c.text}</p><a href="#/servers">Choose servers</a></section>
      <nav className="box short" aria-label="Settings"><a className="line" href="#/algorithm"><Tile icon="magic" tone="violet" size={28} />Your algorithm</a><a className="line" href="#/filters"><Tile icon="filter" tone="grey" size={28} />Filters and privacy</a></nav>
    </aside>
  );
}

function Locked({ id }: { id: string }) {
  const [password, setPassword] = useState('');
  const [busy, run] = useBusy();
  return (
    <Page title={<>Welcome back</>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await new Promise((r) => setTimeout(r, 30)); await attempt(async () => openWith(password)); }); }}>
        <p>Enter your password to open {nameOf(id)} on this device.</p>
        <label>Password<input id="unlock-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="primary" disabled={busy || !password}>{busy ? 'Opening…' : 'Open'}</button>
        <p className="hint" role="status">{app.notice}</p>
        <button type="button" className="plain" onClick={() => { if (confirm('This removes the account from this device. You’ll need your recovery words to get back in.')) signOut(); }}>Forgot it? Remove this account and use your recovery words</button>
      </form>
    </Page>
  );
}
