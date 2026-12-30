import { decode, npubEncode, noteEncode } from 'nostr-tools/nip19';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { addressOf, CLIPS, REPOSTS, tagValue, type NostrEvent } from '../../shared/protocol.ts';
import { openWhy } from './Algorithm.tsx';
import { botKind, isKnown, isSpam, siftFeed, spamReasons, trust } from './guard.ts';
import { app, attempt, deletePost, fileServers, inList, isHidden, LIST, needPost, net, notify, publish, setInList, store, useApp, watchCounts } from './app-state.ts';
import { ClipCard } from './Clips.tsx';
import { openCompose } from './Compose.tsx';
import { Num, Sparks } from './feel.tsx';
import { attachmentsOf, isData, isVideo, loadPhoto, placesFor, warningOf, type Attachment } from './media.ts';
import { replyingTo } from './store.ts';
import { reacted, reasons, sawPost } from './taste.ts';
import { Avatar, count, Folded, Icon, mayLoad, Name, nameOf, Safe, Time, type IconName } from './ui.tsx';

export const fullLink = (id: string) => location.origin + location.pathname + postLink(id);
export const postLink = (id: string) => `#/${CLIPS.includes(store.posts.get(id)?.kind ?? 0) ? 'clips' : 'post'}/${noteEncode(id)}`;
export function needAccount() { if (app.me) return true; location.hash = '#/welcome'; return false; }

const PARTS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'’]|(?:nostr:|\b)(?:npub|nprofile|note|nevent|naddr)1[a-z0-9]{50,}|#[\p{L}\p{N}_]+)/giu;
/** Turns links, mentions and hashtags into links. Everything else is shown exactly as typed. */
export function Text({ text, without = [] }: { text: string; without?: string[] }) {
  for (const url of without) text = text.replaceAll(url, '');
  const show = (part: string): ReactNode => {
    if (/^https?:/i.test(part)) {
      try { const u = new URL(part); return <a href={u.href} target="_blank" rel="noopener noreferrer nofollow">{(u.host + u.pathname.replace(/\/$/, '')).slice(0, 48)}</a>; } catch { return part; }
    }
    if (/^(nostr:)?n(pub|profile|ote|event|addr)1/i.test(part)) {
      try {
        const d = decode(part.replace(/^nostr:/i, '').toLowerCase());
        if (d.type === 'npub' || d.type === 'nprofile') { const id = d.type === 'npub' ? d.data : d.data.pubkey; return <a href={`#/person/${npubEncode(id)}`}>@{nameOf(id)}</a>; }
        if (d.type === 'naddr') { const e = store.current(d.data.kind, d.data.pubkey, d.data.identifier); return e && CLIPS.includes(e.kind) ? <a href={postLink(e.id)}>a clip</a> : <span className="quiet">(something this app can’t show yet)</span>; }
        if (d.type === 'note' || d.type === 'nevent') return <a href={postLink(d.type === 'note' ? d.data : d.data.id)}>a post</a>;
      } catch { /* shown as typed */ }
      return part;
    }
    return <a href={`#/search/${encodeURIComponent(part)}`}>{part}</a>;
  };
  return <>{text.trim().split(PARTS).map((p, i) => <Fragment key={i}>{i % 2 ? show(p) : p}</Fragment>)}</>;
}

function Media({ a, author, covered }: { a: Attachment; author: string; covered: string | null }) {
  const [asked, setAsked] = useState(false);
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const [turn, setTurn] = useState(0);
  const video = isVideo(a);
  const show = asked || (covered === null && mayLoad(a.url, author));
  const places = placesFor(a, fileServers());
  useEffect(() => {
    if (!show || video) return;
    let live = true;
    loadPhoto(a, fileServers()).then((s) => { if (live) setSrc(s); }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [show, a.url, a.hash, turn]);
  const shape = a.width && a.height ? { aspectRatio: `${a.width} / ${a.height}` } : { minHeight: 200 };
  if (error) return <div className="media-note"><p>{error}</p><button className="link" onClick={() => { setError(''); setTurn(turn + 1); }}>Try again</button></div>;
  if (!show) return (
    <button className="media-cover" style={shape} onClick={() => setAsked(true)}>
      <span className="disc"><Icon name={covered !== null ? 'eye' : video ? 'play' : 'photo'} size={26} filled /></span><b>{covered !== null ? 'Sensitive content' : `Tap to load this ${video ? 'video' : 'photo'}`}</b>
      <span>{covered || a.alt || (covered === null ? 'Hidden because you don’t follow this person' : 'Tap to show it')}</span>
    </button>
  );
  if (video) return places[turn]
    ? <video key={turn} className="media" style={shape} controls playsInline preload="metadata" aria-label={a.alt || 'Video'} src={places[turn]} onError={() => setTurn(turn + 1)} />
    : <div className="media-note"><p>No server has this video right now.</p><button className="link" onClick={() => setTurn(0)}>Try again</button></div>;
  return src ? <img className="media" style={shape} src={src} alt={a.alt} referrerPolicy="no-referrer" onError={() => setError('This photo couldn’t be shown.')} /> : <div className="media loading" style={shape} />;
}

/** Likes, reposts and replies for a post, and what tapping them does. */
export function useReactions(e: NostrEvent) {
  const me = app.me?.id ?? '';
  const likes = store.likesOf(e.id), reposts = store.repostsOf(e.id);
  const place = addressOf(e);
  const act = (kind: number, done: Map<string, string>, content: string) => () => needAccount() && attempt(async () => {
    const mine = done.get(me);
    if (mine) { await publish(5, '', [['e', mine], ['k', String(kind)]]); return; }
    await publish(kind, content, [['e', e.id], ...(place ? [['a', place]] : []), ['p', e.pubkey], ...(kind === 6 ? [] : [['k', String(e.kind)]])]);
    reacted(e, kind === 7 ? 'like' : 'repost');
  });
  return { me, likes, reposts, replies: store.repliesTo(e.id).filter((r) => !isHidden(r) && !isSpam(r)).length, like: act(7, likes, '+'), repost: act(e.kind === 1 ? 6 : 16, reposts, JSON.stringify(e)) };
}

/** A reaction. It springs when you turn it on, and its number rolls when it changes. */
export function Reaction({ icon, label, n, on, look = 'pill', size = 20, press }: { icon: IconName; label: string; n: number; on?: boolean; look?: string; size?: number; press: () => void }) {
  const [pop, setPop] = useState(0);
  return (
    <button className={look} aria-label={label} aria-pressed={on} onClick={() => { if (on === false) setPop(pop + 1); press(); }}>
      <span key={pop} className={pop ? 'spring go' : 'spring'}><Icon name={icon} size={size} filled={on} />{pop > 0 && icon === 'heart' && <Sparks />}</span><Num n={n} />
    </button>
  );
}

export function Menu({ e, ranked = false, onLess }: { e: NostrEvent; ranked?: boolean; onLess?: () => void }) {
  const mine = e.pubkey === app.me?.id;
  const saved = inList(LIST.saved, 'e', e.id), trusted = isKnown(e.pubkey);
  const item = (icon: IconName, label: string, work: () => Promise<unknown>, account = true) => (
    <button onClick={(ev) => { ev.currentTarget.closest('details')!.open = false; if (!account || needAccount()) attempt(work); }}><Icon name={icon} />{label}</button>
  );
  return (
    <details className="menu" onBlur={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget)) ev.currentTarget.open = false; }}>
      <summary aria-label="More options"><Icon name="more" /></summary>
      <div>
        {item('saved', saved ? 'Remove from saved' : 'Save', async () => { await setInList(LIST.saved, 'e', e.id, !saved); if (!saved) reacted(e, 'save'); })}
        {ranked && reasons.has(e.id) && item('why', 'Why am I seeing this?', async () => openWhy(e), false)}
        {ranked && !mine && item('less', 'Show less like this', async () => { reacted(e, 'less'); notify('Got it. You’ll see less like this.'); onLess?.(); }, false)}
        {item('link', 'Copy link', async () => { await navigator.clipboard.writeText(fullLink(e.id)); notify('Link copied.'); }, false)}
        {mine ? item('trash', 'Delete', async () => {
          if (!confirm('Delete this post? Your servers will be asked to remove it and its photos or video. Copies elsewhere may remain.')) return;
          await deletePost(e);
        }) : <>
          {!trusted && spamReasons(e) && item('check', 'This isn’t spam', async () => { trust(e.pubkey); notify(`Posts from ${nameOf(e.pubkey)} won’t be hidden as spam.`); }, false)}
          {item('mute', `Mute ${nameOf(e.pubkey)}`, async () => { await setInList(LIST.muted, 'p', e.pubkey, true); notify('Muted. You can undo this in Filters and privacy.'); })}
          {item('flag', 'Report', async () => {
            const why = prompt('What’s wrong with this post? Server owners will see your report, and it’s public.');
            if (why) { await publish(1984, why, [['e', e.id, 'other'], ['p', e.pubkey]]); notify('Reported to the owners of your servers.'); }
          })}
        </>}
      </div>
    </details>
  );
}

/** Marks accounts run by software, so nobody mistakes one for a person. */
export function BotTag({ id }: { id: string }) {
  const kind = botKind(id);
  return kind && <span className="bot-tag" title={kind === 'says' ? 'This account says it’s run by software' : 'This account posts so often or so regularly that it’s probably run by software'}>{kind === 'says' ? 'Bot' : 'Seems automatic'}</span>;
}

type Shown = { e: NostrEvent; big?: boolean; by?: string; ranked?: boolean };
export const PostView = (p: Shown) => <Safe instead={<p className="post quiet">This post can’t be shown.</p>}><PostBody {...p} /></Safe>;
function PostBody({ e, big = false, by, ranked = false }: Shown) {
  useApp();
  const { me, likes, reposts, replies, like, repost } = useReactions(e);
  const clip = CLIPS.includes(e.kind);
  const files = clip ? [] : attachmentsOf(e);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ranked || !box.current) return;
    let timer: ReturnType<typeof setTimeout>;
    const watch = new IntersectionObserver(([x]) => { clearTimeout(timer); if (x.isIntersecting) timer = setTimeout(() => sawPost(e), 1500); }, { threshold: 0.5 });
    watch.observe(box.current);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, [ranked]);
  const covered = app.prefs.hideSensitive && e.pubkey !== me ? warningOf(e) : null;
  const data = isData(e);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const folded = !big && !full && (e.content.length > 900 || e.content.split('\n').length > 16);
  const servers = [...(net.seenOn.get(e.id) ?? [])].filter((u) => net.links.has(u)).length;
  const parent = e.kind === 1 && !big ? replyingTo(e) : null;
  return (
    <article ref={box} className={big ? 'post big' : 'post'}>
      {by && <div className="reposted"><Icon name="repost" size={18} /><span>{by === me ? 'You' : nameOf(by)} reposted</span></div>}
      <header>
        <a href={`#/person/${npubEncode(e.pubkey)}`} tabIndex={-1}><Avatar id={e.pubkey} /></a>
        <div><Name id={e.pubkey} /><span className="row tight"><a className="quiet" href={postLink(e.id)}><Time at={e.created_at} /></a><BotTag id={e.pubkey} /></span></div>
        <Menu e={e} ranked={ranked} />
      </header>
      {parent && <a className="quiet" href={postLink(parent)}>Replying to {store.posts.get(parent) ? nameOf(store.posts.get(parent)!.pubkey) : 'a post'}</a>}
      {data && !open
        ? <button className="media-cover small" onClick={() => setOpen(true)}><b>Data from another app</b><span>Not written for people. Tap to show it</span></button>
        : covered !== null && !open && !files.length
        ? <button className="media-cover small" onClick={() => setOpen(true)}><b>Sensitive content</b><span>{covered || 'Tap to show it'}</span></button>
        : (tagValue(e, 'title') || e.content.trim()) && <><p className={folded ? 'words folded' : 'words'}><Text text={e.kind === 20 ? [tagValue(e, 'title'), e.content].filter(Boolean).join('\n') : e.content} without={files.map((f) => f.url)} /></p>{folded && <button className="link more" onClick={() => setFull(true)}>Show more</button>}</>}
      {clip && <ClipCard e={e} />}
      {files.length > 0 && <div className={files.length > 1 ? 'shot gallery' : 'shot'}>{files.map((a) => <Media key={a.url} a={a} author={e.pubkey} covered={covered} />)}</div>}
      <footer>
        {e.kind !== 42 && <>
          <Reaction icon="reply" label={`Reply. ${replies} replies`} n={replies} press={() => needAccount() && openCompose({ reply: e })} />
          <Reaction icon="repost" label={`Repost. ${reposts.size} reposts`} n={reposts.size} on={reposts.has(me)} press={repost} />
        </>}
        <Reaction icon="heart" look="pill like" label={`Like. ${likes.size} likes`} n={likes.size} on={likes.has(me)} press={like} />
        <span className="quiet kept">{servers ? `On ${servers} of your servers` : 'Waiting for a server'}<Icon name={servers ? 'checks' : 'clock'} size={18} /></span>
      </footer>
    </article>
  );
}

/** A list of posts, newest first. Reposts show the original. */
export function Posts({ posts: all, empty, more, ranked = false, strangers = false }: { posts: NostrEvent[]; empty: ReactNode; ranked?: boolean; /** Tidies away spam and bots. Leave off where the reader chose whose posts to see. */ strangers?: boolean; more?: (before: number) => Promise<unknown> }) {
  const [shown, setShown] = useState(30);
  const [busy, setBusy] = useState(false);
  const { good: posts, spam, bots } = strangers ? siftFeed(all.filter((e) => !isHidden(e))) : { good: all, spam: [], bots: [] };
  const seen = new Set<string>();
  const rows = posts.filter((e) => !isHidden(e)).slice(0, shown).flatMap((e) => {
    const id = REPOSTS.includes(e.kind) ? tagValue(e, 'e') ?? '' : e.id;
    const original = store.posts.get(id);
    if (seen.has(id)) return [];
    if (!original) { if (id) needPost(id); return []; }
    seen.add(id);
    return isHidden(original) ? [] : [{ key: e.id, original, by: REPOSTS.includes(e.kind) ? e.pubkey : undefined }];
  });
  const ids = rows.map((r) => r.original.id);
  useEffect(() => watchCounts(ids), [ids.join()]);
  const away = [spam.length && count(spam.length, 'likely spam post'), bots.length && count(bots.length, 'automatic post')].filter(Boolean).join(' and ');
  const folded = away && <Folded what={`${away} hidden.`}>{[...spam, ...bots].sort((a, b) => b.created_at - a.created_at).slice(0, 50).map((e) => <PostView key={e.id} e={e} />)}</Folded>;
  if (!rows.length) return <>{folded}{empty}</>;
  return (
    <>
      {folded}
      {rows.map((r) => <PostView key={r.key} e={r.original} by={r.by} ranked={ranked} />)}
      {(posts.length > shown || more) && all.length >= 20 && (
        <button className="plain wide" disabled={busy} onClick={async () => { setBusy(true); await more?.(posts.at(-1)!.created_at); setShown(shown + 30); setBusy(false); }}>{busy ? 'Loading…' : 'Show older posts'}</button>
      )}
    </>
  );
}
