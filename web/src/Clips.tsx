import { noteEncode } from 'nostr-tools/nip19';
import { useEffect, useRef, useState } from 'react';
import { COMMENT, tagValue, type NostrEvent } from '../../shared/protocol.ts';
import { openWhy, whyText } from './Algorithm.tsx';
import { app, attempt, fileServers, follows, isHidden, needPost, net, notify, publish, setFollow, setPrefs, store, useApp, watchCounts } from './app-state.ts';
import { openCompose } from './Compose.tsx';
import { ALTERED, alteredAt, attachmentsOf, downloading, dropFile, loadPhoto, placesFor, warningOf, type Attachment } from './media.ts';
import { calm } from './feel.tsx';
import { readId } from './Pages.tsx';
import { isSpam } from './guard.ts';
import { fullLink, Menu, needAccount, postLink, Reaction, Text, useReactions } from './Post.tsx';
import { commentTags } from './store.ts';
import { forYou, gatherClips, isClip, reacted, reasons, watched } from './taste.ts';
import { Avatar, count, Empty, Folded, Icon, mayPlay, Name, nameOf, Tabs, Time, useBusy } from './ui.tsx';

/** The still picture for a clip, tried from each server in turn. */
export function Cover({ e }: { e: NostrEvent }) {
  const [turn, setTurn] = useState(0);
  const places = (attachmentsOf(e)[0]?.covers ?? []).flatMap((url) => placesFor({ url, type: '', hash: /[0-9a-f]{64}/.exec(url)?.[0] ?? '', width: 0, height: 0, alt: '', spares: [] }, fileServers()));
  return places[turn] ? <img className="cover" src={places[turn]} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setTurn(turn + 1)} /> : null;
}
/** Some apps put the caption in the title, some in the text, and some in both. */
export function captionOf(e: NostrEvent) {
  const title = (tagValue(e, 'title') ?? '').trim(), text = e.content.trim();
  return !title || text.startsWith(title) ? text : !text || title.startsWith(text) ? title : `${title}\n${text}`;
}
/** A clip shown inside a feed or a grid. Opens the full-screen viewer. */
export function ClipCard({ e, caption = false }: { e: NostrEvent; caption?: boolean }) {
  const file = attachmentsOf(e)[0];
  const covered = app.prefs.hideSensitive && e.pubkey !== app.me?.id && warningOf(e) !== null;
  return (
    <a className="clip-card" href={postLink(e.id)} aria-label={`Watch: ${(captionOf(e) || 'clip').slice(0, 80)}`}>
      {file && !covered && mayPlay(file.url, e.pubkey) && <Cover e={e} />}
      <span className="disc"><Icon name="play" size={26} filled /></span>{covered && <b>Sensitive content</b>}{caption && <span className="clip">{captionOf(e)}</span>}
    </a>
  );
}

let soundOn = false;

export function ClipsPage({ code }: { code: string }) {
  useApp();
  const first = readId(code);
  const [tab, setTab] = useState(0);
  const [ids, setIds] = useState<string[]>(first ? [first] : []);
  const [at, setAt] = useState(0);
  const [ready, setReady] = useState(false);
  const [searched, setSearched] = useState(false);
  const [again, setAgain] = useState(false);
  const [talking, setTalking] = useState(false);
  const [sound, setSound] = useState(soundOn);
  const [playing, setPlaying] = useState('');
  const [loaded, setLoaded] = useState('');
  /** Clips whose files can't be found any more. They're skipped before anyone reaches them. */
  const gone = useRef(new Set<string>());
  const reel = useRef<HTMLDivElement>(null);
  soundOn = sound;

  useEffect(() => {
    if (first) needPost(first);
    const patience = setTimeout(() => setReady(true), 2500);
    const giveUp = setTimeout(() => setSearched(true), 9000);
    const stop = gatherClips((url) => { if (net.links.get(url)?.state === 'on') setTimeout(() => { setReady(true); setSearched(true); }, 900); });
    return () => { clearTimeout(patience); clearTimeout(giveUp); stop(); };
  }, []);
  useEffect(() => watchCounts(ids.slice(-20)), [ids]); // keeps likes and comments live
  // Chooses only a few at a time, so each choice can use what was just learned.
  useEffect(() => {
    if (!ready || ids.length - at > 2) return;
    const people = follows();
    const next = tab === 0 ? forYou('clips', ids.length ? 2 : 4, [...gone.current, ...ids], again) : store.list((e) => isClip(e) && people.includes(e.pubkey) && !ids.includes(e.id) && !gone.current.has(e.id) && !isHidden(e)).slice(0, 5);
    if (next.length) setIds([...ids, ...next.map((e) => e.id)]);
  }, [ready, at, ids, tab, store.version]);

  const clips = ids.flatMap((id) => store.posts.get(id) ?? []).filter((e) => isClip(e) && !isHidden(e));
  const now = clips[at];
  useEffect(() => { if (now) history.replaceState(history.state, '', `#/clips/${noteEncode(now.id)}`); }, [now?.id]);
  const go = (to: number) => { const r = reel.current; r?.scrollTo({ top: Math.max(0, to) * r.clientHeight, behavior: calm() ? 'auto' : 'smooth' }); };
  const restart = (nextTab: number, repeat = false) => { setTab(nextTab); setAgain(repeat); setIds([]); setAt(0); reel.current?.scrollTo({ top: 0 }); };
  useEffect(() => {
    const press = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('dialog[open]') || (ev.target as HTMLElement).closest?.('input, textarea, details')) return;
      if (ev.key === 'ArrowDown' || ev.key === 'j') go(at + 1);
      else if (ev.key === 'ArrowUp' || ev.key === 'k') go(at - 1);
      else if (ev.key === 'm') setSound(!sound);
      else return;
      ev.preventDefault();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });

  return (
    <div className={talking && now ? 'clips talking' : 'clips'}>
      <header><h1 className="hidden">Clips</h1><Tabs items={['For you', 'Following']} now={tab} pick={(i) => restart(i)} />
        <a className="icon push" href="#/algorithm" aria-label="Your algorithm" title="Your algorithm"><Icon name="filter" /></a>
        <button className="plain wide-only" onClick={() => needAccount() && openCompose({ clip: true })}><Icon name="plus" size={18} />New clip</button></header>
      <div className="reel" ref={reel} onScroll={(ev) => { const r = ev.currentTarget; const i = Math.round(r.scrollTop / r.clientHeight); if (i !== at) setAt(i); }}>
        {clips.map((e, i) => <ClipView key={e.id} e={e} active={i === at} near={i >= at - 1 && i <= at + 2} settled={!!now && playing === now.id && (i <= at + 1 || loaded === clips[at + 1]?.id)} onPlaying={() => setPlaying(e.id)} onReady={(missing) => { if (missing && i > at) { gone.current.add(e.id); setIds(ids.filter((id) => id !== e.id)); } else if (i === at + 1) setLoaded(e.id); }} sound={sound} setSound={setSound} ranked={tab === 0} talk={() => setTalking(!talking)} next={() => go(i + 1)} />)}
        <div className="clip-slide" key={`end ${clips.length}`}>{/* a new element each time, so the browser doesn’t stay pinned to it when clips arrive */}<div className="frame end">
          {!ready || (!clips.length && !searched) ? <p>Finding clips…</p> : <><h2>{clips.length ? 'You’re all caught up' : tab ? 'No clips from people you follow' : 'No clips yet'}</h2>
            <p>{clips.length || !tab ? 'New clips show up here as people post them.' : 'Follow creators to see their clips here.'}</p>
            {tab === 0 && <button className="plain" onClick={() => restart(0, true)}>Watch again</button>}</>}
        </div></div>
      </div>
      <div className="steps wide-only"><button className="icon" aria-label="Previous clip" disabled={!at} onClick={() => go(at - 1)}><Icon name="up" /></button><button className="icon" aria-label="Next clip" disabled={at >= clips.length} onClick={() => go(at + 1)}><Icon name="down" /></button></div>
      {talking && now && <Talk key={now.id} e={now} close={() => setTalking(false)} />}
    </div>
  );
}

/** Gets a clip ready. It's checked before it plays, but a slow one plays first, is checked once it has loaded, and stops if that fails. */
function useClip(file: Attachment, wanted: boolean, active: boolean) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const turn = useRef(0), started = useRef(false), unchecked = useRef(false);
  const places = placesFor(file, fileServers());
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    turn.current = 0;
    started.current = unchecked.current = false;
    loadPhoto(file, fileServers()).then((s) => { if (live && !started.current) { started.current = true; setSrc(s); } }, (x) => { if (live && !started.current) setError(x.message); });
    return () => { live = false; setSrc(''); setError(''); if (file.hash) dropFile(file.hash); };
  }, [wanted]);
  useEffect(() => {
    if (!wanted || !active || src || error) return;
    // Streaming starts sooner on a slow connection, but only if nothing else is downloading. So the check gives way to it.
    let waits = 0;
    const patience = setInterval(() => {
      if (started.current) return clearInterval(patience);
      const { place, left } = downloading(file.hash);
      if (++waits < 3 ? left < 6 || left === Infinity : left < 3 && waits < 12) return;
      clearInterval(patience);
      // Skips the addresses the check has already found to be missing or altered.
      turn.current = Math.max(0, places.indexOf(place));
      started.current = unchecked.current = true;
      if (file.hash) dropFile(file.hash);
      setSrc(places[turn.current]);
    }, 600);
    return () => clearInterval(patience);
  }, [wanted, active, src, error]);
  /** The next place that has it, if there is one. */
  const failed = () => { const next = src.startsWith('blob:') ? undefined : places.find((p, i) => i > turn.current && !alteredAt.has(p)); turn.current = next ? places.indexOf(next) : turn.current; if (next) setSrc(next); else { setSrc(''); setError('This clip can’t be played right now.'); } };
  const buffered = (v: HTMLVideoElement) => {
    if (!unchecked.current || !file.hash || !v.duration || !v.buffered.length || v.buffered.end(v.buffered.length - 1) < v.duration - 0.3) return;
    unchecked.current = false;
    const playing = places[turn.current];
    const stillHere = () => started.current && v.isConnected;
    // If the copy being played was altered, this switches to a good one, or stops if there isn't any.
    loadPhoto(file, fileServers()).then((s) => { if (stillHere() && alteredAt.has(playing)) setSrc(s); }, (x) => { if (stillHere() && x.message === ALTERED) { setSrc(''); setError(x.message); } });
  };
  return { src, error, failed, buffered };
}

type ClipProps = { e: NostrEvent; active: boolean; near: boolean; settled: boolean; onPlaying: () => void; onReady: (missing: boolean) => void; sound: boolean; setSound: (on: boolean) => void; ranked: boolean; talk: () => void; next: () => void };
function ClipView({ e, active, near, settled, onPlaying, onReady, sound, setSound, ranked, talk, next }: ClipProps) {
  const file = attachmentsOf(e)[0];
  const warning = warningOf(e);
  const covered = warning !== null && app.prefs.hideSensitive && e.pubkey !== app.me?.id;
  const [asked, setAsked] = useState(false);
  const [wanted, setWanted] = useState(false);
  const [moving, setMoving] = useState(false);
  const [paused, setPaused] = useState(calm);
  const [heart, setHeart] = useState(0);
  const [full, setFull] = useState(false);
  const [busy, run] = useBusy();
  const video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLElement>(null), tap = useRef<ReturnType<typeof setTimeout>>(undefined);
  const time = useRef({ watched: 0, last: 0 });
  const allowed = asked || (!covered && mayPlay(file.url, e.pubkey));
  const { likes, reposts, replies, me, like, repost } = useReactions(e);

  // The clip being watched comes first. The next ones are only fetched once it's playing.
  useEffect(() => { if (!near || !allowed) { setWanted(false); setMoving(false); } else if (active || settled) setWanted(true); }, [near, allowed, active, settled]);
  const { src, error, failed, buffered } = useClip(file, wanted, active);
  useEffect(() => { if (src || error) onReady(!!error); }, [src, error]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (!active || paused) { v.pause(); if (!active) v.currentTime = 0; return; }
    // Browsers refuse sound until the person has tapped something, so fall back to silent.
    v.play().catch((x) => { if (x.name !== 'NotAllowedError') return; if (sound) setSound(false); else setPaused(true); });
  }, [active, paused, src, sound]);
  useEffect(() => { if (!active) return; time.current = { watched: 0, last: 0 }; return () => watched(e, time.current.watched); }, [active]);
  useEffect(() => { const hide = () => { if (document.hidden) video.current?.pause(); else if (active && !paused) video.current?.play().catch(() => {}); }; document.addEventListener('visibilitychange', hide); return () => document.removeEventListener('visibilitychange', hide); }, [active, paused]);

  const press = () => {
    if (tap.current) { clearTimeout(tap.current); tap.current = undefined; if (!needAccount()) return; setHeart(heart + 1); if (!likes.has(me)) like(); return; }
    tap.current = setTimeout(() => { tap.current = undefined; setPaused((p) => !p); }, 230);
  };
  const ticked = () => {
    const v = video.current!, step = v.currentTime - time.current.last;
    if (step > 0 && step < 1.5) time.current.watched += step;
    time.current.last = v.currentTime;
    if (bar.current && v.duration) bar.current.style.width = `${(v.currentTime / v.duration) * 100}%`;
  };
  const why = ranked ? reasons.get(e.id)?.why[0] : undefined;
  const mine = e.pubkey === me;
  const host = (() => { try { return new URL(file.url).host; } catch { return 'another server'; } })();
  return (
    <article className="clip-slide" aria-label={`Clip by ${nameOf(e.pubkey)}`} inert={!active}>
      <div className="frame">
        {allowed && <Cover e={e} />}
        {allowed && src && !error && <video ref={video} src={src} loop playsInline muted={!sound} className={file.width > file.height * 0.75 ? 'whole' : ''} aria-label={file.alt || 'Clip'} onTimeUpdate={ticked} onProgress={(ev) => buffered(ev.currentTarget)} onPlaying={() => { setMoving(true); if (active) onPlaying(); }} onError={failed} />}
        {allowed && !error && <button className="touch" aria-label={paused ? 'Play' : 'Pause'} onClick={press}>{paused && active && <Icon name="play" size={76} filled />}</button>}
        {heart > 0 && <span key={heart} className="burst" aria-hidden="true"><Icon name="heart" size={110} filled /></span>}
        {!allowed && (covered
          ? <button className="ask" onClick={() => setAsked(true)}><Icon name="play" size={40} filled /><b>Sensitive content</b><span>{warning || 'Tap to show it'}</span></button>
          : <div className="ask"><Icon name="play" size={40} filled /><b>Play clips from anyone?</b><span>Clips are kept on many different hosts. Each host you play from can see your internet address. This one is on {host}.</span>
            <button className="primary" onClick={() => setPrefs({ clips: 'all' })}>Play all clips</button><button className="plain" onClick={() => setAsked(true)}>Just this one</button></div>)}
        {error && <div className="ask"><b>{error}</b><button className="plain" onClick={next}>Next clip</button></div>}
        {allowed && !error && <button className="icon sound" aria-label={sound ? 'Turn sound off' : 'Turn sound on'} onClick={() => setSound(!sound)}><Icon name={sound ? 'sound' : 'muted'} /></button>}
        <div className="about">
          <div className="row"><Avatar id={e.pubkey} size={40} /><Name id={e.pubkey} />
            {!mine && !follows().includes(e.pubkey) && <button className="follow" disabled={busy} onClick={() => needAccount() && run(() => attempt(() => setFollow(e.pubkey, true)))}>Follow</button>}</div>
          {captionOf(e) && <p className={full ? 'words open' : 'words'} onClick={() => setFull(!full)}><Text text={captionOf(e)} without={[file.url]} /></p>}
          {why && <button className="why" onClick={() => openWhy(e)}>{whyText(why, e)}</button>}
        </div>
        <div className={allowed && active && !moving && !error && !paused ? 'progress loading' : 'progress'}><i ref={bar} /></div>
      </div>
      <div className="actions">
        <Reaction icon="heart" look="act like" size={27} label={`Like. Likes: ${likes.size}`} n={likes.size} on={likes.has(me)} press={like} />
        <Reaction icon="reply" look="act" size={27} label={`Comments: ${replies}`} n={replies} press={talk} />
        <Reaction icon="repost" look="act" size={27} label={`Repost. Reposts: ${reposts.size}`} n={reposts.size} on={reposts.has(me)} press={repost} />
        <Reaction icon="share" look="act" size={26} label="Copy link" n={0} press={() => attempt(async () => { await navigator.clipboard.writeText(fullLink(e.id)); reacted(e, 'share'); notify('Link copied.'); })} />
        <Menu e={e} ranked={ranked} onLess={next} />
      </div>
    </article>
  );
}

function Talk({ e, close }: { e: NostrEvent; close: () => void }) {
  const [text, setText] = useState('');
  const [to, setTo] = useState<NostrEvent | null>(null);
  const [busy, run] = useBusy();
  const list = (id: string) => store.repliesTo(id).filter((r) => !isHidden(r) && !isSpam(r)).sort((a, b) => a.created_at - b.created_at);
  const all = (id: string, depth = 0): NostrEvent[] => (depth > 8 ? [] : list(id).flatMap((r) => [r, ...all(r.id, depth + 1)]));
  const send = () => run(async () => { if (await attempt(() => publish(COMMENT, text.trim(), commentTags(to ?? e)))) { reacted(e, 'reply'); setText(''); setTo(null); } });
  const top = list(e.id), spam = store.repliesTo(e.id).filter((r) => !isHidden(r) && isSpam(r));
  return (
    <section className="talk" aria-label="Comments">
      <header className="page-head"><h2>Comments</h2><button className="icon" aria-label="Close comments" onClick={close}><Icon name="close" /></button></header>
      <div className="said">
        {top.map((r) => <div key={r.id}><Comment e={r} reply={setTo} />{all(r.id).map((x) => <div className="nested" key={x.id}><Comment e={x} reply={setTo} /></div>)}</div>)}
        {!top.length && <Empty icon="reply" title="No comments yet"><p>Say something nice.</p></Empty>}
        {spam.length > 0 && <Folded what={`${count(spam.length, 'likely spam comment')} hidden.`}>{spam.slice(0, 50).map((r) => <Comment key={r.id} e={r} reply={setTo} />)}</Folded>}
      </div>
      <form className="row" onSubmit={(ev) => { ev.preventDefault(); if (needAccount() && text.trim()) send(); }}>
        {to && <p className="quiet full">Replying to {nameOf(to.pubkey)} <button type="button" className="link" onClick={() => setTo(null)}>Cancel</button></p>}
        <input id="comment-text" className="grow" maxLength={2000} autoComplete="off" aria-label="Your comment" placeholder="Add a comment" value={text} onChange={(ev) => setText(ev.target.value)} />
        <button className="primary round" aria-label={busy ? 'Sending' : 'Send'} disabled={busy || !text.trim()}><Icon name="send" filled /></button>
      </form>
    </section>
  );
}
function Comment({ e, reply }: { e: NostrEvent; reply: (e: NostrEvent) => void }) {
  const { likes, me, like } = useReactions(e);
  return (
    <div className="comment"><Avatar id={e.pubkey} size={36} /><div><Name id={e.pubkey} /> <span className="quiet"><Time at={e.created_at} /></span><p className="words"><Text text={e.content} /></p>
      <div className="row quiet"><button aria-pressed={likes.has(me)} onClick={like}>{likes.has(me) ? 'Liked' : 'Like'}{likes.size ? ` (${likes.size})` : ''}</button><button onClick={() => { if (needAccount()) { reply(e); document.getElementById('comment-text')?.focus(); } }}>Reply</button></div></div></div>
  );
}
