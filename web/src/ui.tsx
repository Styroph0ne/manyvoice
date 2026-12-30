import { npubEncode } from 'nostr-tools/nip19';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { app, fileServers, follows, needPerson, store } from './app-state.ts';
import { calm, Glide } from './feel.tsx';
import { ICONS } from './icons.ts';
import { placesFor } from './media.ts';

export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 22, filled = false }: { name: IconName; size?: number; filled?: boolean }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 256 256" fill="currentColor"><path d={ICONS[name][filled ? 1 : 0]} /></svg>
);
export type Tone = 'blue' | 'pink' | 'orange' | 'green' | 'sky' | 'red' | 'violet' | 'teal' | 'grey';
/** A solid icon on a small colourful tile. */
export const Tile = ({ icon, tone, size = 32 }: { icon: IconName; tone: Tone; size?: number }) => <span className={`tile ${tone}`} style={{ width: size, height: size }}><Icon name={icon} size={size * 0.62} filled /></span>;
export const Logo = () => <svg aria-hidden="true" width="36" height="36" viewBox="0 0 64 64"><defs><linearGradient id="logo" x1="0" y1="0" x2="0.6" y2="1"><stop stopColor="#4fb4f7" /><stop offset="1" stopColor="#1a72cc" /></linearGradient></defs><rect width="64" height="64" rx="20" fill="url(#logo)" /><path d="M15 20V44M23.500 23V33M32 28V39M40.500 23V33M49 20V44" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" /></svg>;

export const shortId = (id: string) => { const n = npubEncode(id); return `${n.slice(0, 9)}…${n.slice(-4)}`; };
export const profileLink = (id: string) => `#/person/${npubEncode(id)}`;
export function nameOf(id: string) { needPerson(id); return store.profile(id)?.name || shortId(id); }
/** Everyone gets one of seven colours, made from their ID, so it's the same everywhere. */
const hue = (seed: string) => parseInt(seed.slice(0, 6), 16) % 7 || 0;
export const Name = ({ id }: { id: string }) => <a className={`name hue${hue(id)}`} href={profileLink(id)}>{nameOf(id)}</a>;

const initials = (name: string) => { const w = name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/); return ((w[0]?.[0] ?? '?') + (w.length > 1 ? w.at(-1)![0] : '')).toUpperCase(); };

/** Loading a picture tells its host your internet address, so strangers' pictures wait until you ask. */
export function mayLoad(url: string, author: string) {
  if (app.prefs.photos === 'all') return true;
  if (app.prefs.photos === 'tap') return author === app.me?.id;
  return author === app.me?.id || follows().includes(author) || fileServers().some((s) => url.startsWith(`${s.url}/`));
}

/** Clips come from many hosts, so people can choose once to let them all play. */
export const mayPlay = (url: string, author: string) => app.prefs.clips === 'all' || mayLoad(url, author);

export function Badge({ seed, name, picture = '', size = 46, square = false }: { seed: string; name: string; picture?: string; size?: number; square?: boolean }) {
  const [broken, setBroken] = useState(0);
  const hash = /[0-9a-f]{64}/.exec(picture)?.[0] ?? '';
  const places = picture ? placesFor({ url: picture, type: '', hash, width: 0, height: 0, alt: '', spares: [] }, fileServers()) : [];
  return (
    <span className={`badge back${hue(seed)}`} aria-hidden="true" style={{ width: size, height: size, borderRadius: square ? '30%' : '50%', fontSize: size * 0.38 }}>
      {places[broken] ? <img src={places[broken]} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(broken + 1)} /> : initials(name)}
    </span>
  );
}
export function Avatar({ id, size }: { id: string; size?: number }) {
  const picture = store.profile(id)?.picture ?? '';
  return <Badge seed={id} name={nameOf(id)} picture={mayLoad(picture, id) ? picture : ''} size={size} />;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'long' });
export function Time({ at }: { at: number }) {
  at = Math.min(Math.max(Number(at) || 0, 0), 4e9);
  const s = at - Date.now() / 1000;
  const [n, unit] = s > -60 ? [0, 'second'] as const : s > -3600 ? [s / 60, 'minute'] as const : s > -86400 ? [s / 3600, 'hour'] as const : [s / 86400, 'day'] as const;
  const d = new Date(at * 1000);
  return <time dateTime={d.toISOString()} title={d.toLocaleString()}>{s > -604800 ? rtf.format(Math.round(n), unit) : d.toLocaleDateString()}</time>;
}

export const Page = ({ title, back, action, children }: { title: ReactNode; back?: boolean; action?: ReactNode; children: ReactNode }) => (
  <>
    <header className="page-head">
      {back && <button className="icon" aria-label="Back" onClick={() => (history.length > 1 ? history.back() : (location.hash = '#/'))}><Icon name="back" /></button>}
      <h1>{title}</h1>
      {action}
    </header>
    {children}
  </>
);
export const Tabs = ({ items, now, pick }: { items: string[]; now: number; pick: (i: number) => void }) => (
  <div className="tabs"><Glide />{items.map((t, i) => <button key={t} aria-pressed={i === now} onClick={() => pick(i)}>{t}</button>)}</div>
);
export const Empty = ({ title, icon = 'smile', children }: { title: string; icon?: IconName; children?: ReactNode }) => <div className="empty"><span className="float"><Tile icon={icon} tone="blue" size={76} /></span><h2>{title}</h2>{children}</div>;
/** Shaped like what's coming, so nothing jumps when it arrives. */
export const Waiting = ({ rows = false }: { rows?: boolean }) => <div className={rows ? 'waiting rows' : 'waiting'} role="status"><span className="hidden">Loading…</span>{[0, 1, 2].map((i) => <div key={i} aria-hidden="true"><i /><span><b /><b /></span></div>)}</div>;

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  const leaving = useRef(false);
  const leave = () => {
    if (leaving.current) return;
    if (calm()) return close();
    leaving.current = true;
    ref.current!.classList.add('leaving');
    setTimeout(close, 150);
  };
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); leave(); }} onMouseDown={(e) => { if (e.target === ref.current) leave(); }}>
      <header className="page-head"><h2>{title}</h2><button className="icon" aria-label="Close" onClick={leave}><Icon name="close" /></button></header>
      {children}
    </dialog>
  );
}
/** If something inside can't be shown, only that part is replaced, never the whole app. */
export class Safe extends Component<{ children: ReactNode; instead: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() { return this.state.broken ? this.props.instead : this.props.children; }
}
/** Runs a task while showing that it's busy. */
export function useBusy(): [boolean, (work: () => Promise<unknown>) => Promise<void>] {
  const [busy, set] = useState(false);
  return [busy, async (work) => { set(true); try { await work(); } finally { set(false); } }];
}

/** Says how many things were put away, and shows them when asked. */
export function Folded({ what, children }: { what: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className="folded-away"><button className="link" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="shield" size={18} />{what}<b>{open ? 'Hide' : 'Show'}</b></button>{open && children}</div>;
}
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
