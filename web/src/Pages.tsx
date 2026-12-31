import { decode, npubEncode } from 'nostr-tools/nip19';
import { useEffect, useRef, useState } from 'react';
import { CLIPS, COMMENT, isHex64, REPOSTS, type Filter, type NostrEvent } from '../../shared/protocol.ts';
import { endangersChildren } from '../../shared/safety.ts';
import { aboutPosts, activity, addFile, app, attempt, follows, inList, isHidden, LIST, list, needPost, net, notify, seeActivity, setFollow, setInList, setProfile, store, useApp, watchCounts } from './app-state.ts';
import { Look, Search } from './App.tsx';
import { ClipCard } from './Clips.tsx';
import { sift } from './guard.ts';
import { FirstSteps } from './Joining.tsx';
import { attachmentsOf, prepare } from './media.ts';
import { needAccount, Posts, PostView, postLink, Text } from './Post.tsx';
import { replyingTo, threadStart } from './store.ts';
import { forYou, isClip, isPost, useLiked } from './taste.ts';
import { Avatar, count, Dialog, Empty, Folded, Icon, Name, nameOf, Page, shortId, Tabs, Time, useBusy, Waiting } from './ui.tsx';

/** Keeps a live request open while a page is showing. */
export function useLive(filters: Filter[] | null) {
  const key = JSON.stringify(filters);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!filters) return;
    setReady(false);
    const timer = setTimeout(() => setReady(true), 4000);
    const stop = net.subscribe(filters, (e) => { store.add(e); }, { onDone: () => setReady(true) });
    return () => { clearTimeout(timer); stop(); };
  }, [key]);
  return ready;
}
const older = (f: Filter) => (before: number) => net.query([{ ...f, until: before - 1, limit: 40 }], (e) => { store.add(e); });
/** Turns npub1…, note1… or plain hex from a link into an ID. */
export function readId(code: string): string {
  if (/^[0-9a-f]{64}$/.test(code)) return code;
  try { const d = decode(code); return d.type === 'npub' || d.type === 'note' ? d.data : d.type === 'nprofile' ? d.data.pubkey : d.type === 'nevent' ? d.data.id : ''; } catch { return ''; }
}

export function HomePage() {
  useApp();
  const [tab, setTab] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const liked = useLiked();
  const waiting = useRef(0);
  const [since] = useState(() => Date.now() / 1000 - 5);
  const people = new Set([...follows(), app.me?.id]);
  const all: Filter = { kinds: [1, 20], limit: 80 };
  const ready = useLive([all]);
  /** The best of what's unseen, then things seen before if that runs out. */
  const fill = (count: number, before: string[]) => { const fresh = forYou('posts', count, before).map((e) => e.id); return [...before, ...fresh, ...(fresh.length < count ? forYou('posts', count - fresh.length, [...before, ...fresh], true).map((e) => e.id) : [])]; };
  useEffect(() => {
    if (!ready || !liked || picked.length >= 30) return; // slow servers are still answering, so it keeps filling up
    watchCounts(store.list(isPost).slice(0, 150).map((e) => e.id)); // the ranking needs to know who liked what
    // Waits for a short pause in what's arriving, but not for long: on a slow connection there may be no pause.
    waiting.current ||= Date.now();
    const timer = setTimeout(() => { waiting.current = 0; setPicked(fill(30 - picked.length, picked)); }, Math.max(0, Math.min(700, waiting.current + 1500 - Date.now())));
    return () => clearTimeout(timer);
  }, [ready, liked, picked.length, store.posts.size]);
  const mine: Filter = { kinds: [1, 6, 16, 20, ...CLIPS], authors: [...people].filter((p): p is string => !!p) };
  const tests = [() => false, (e: NostrEvent) => people.has(e.pubkey) && (isPost(e) || isClip(e) || REPOSTS.includes(e.kind)), (e: NostrEvent) => isPost(e) && attachmentsOf(e).length > 0, isPost];
  return (
    <Page title="Home" action={<span className="phone-only row"><Look /><a className="icon" href="#/activity" aria-label="Activity"><Icon name="bell" size={24} /></a><a href={app.me ? `#/person/${npubEncode(app.me.id)}` : '#/welcome'} aria-label="Your profile">{app.me ? <Avatar id={app.me.id} size={36} /> : <span className="icon"><Icon name="person" size={24} /></span>}</a></span>}>
      <Tabs items={['For you', 'Following', 'Media', 'Everyone']} now={tab} pick={(i) => { setTab(i); if (!i) setPicked([]); }} />
      <FirstSteps />
      <Posts key={tab} ranked={tab === 0} strangers={tab > 1} posts={tab === 0 ? [...store.list((e) => e.pubkey === app.me?.id && isPost(e) && e.created_at > since), ...picked.flatMap((id) => store.posts.get(id) ?? [])] : store.list(tests[tab])}
        more={tab === 0 ? async (before) => { await older(all)(before); setPicked(fill(30, picked)); } : tab === 1 ? (app.me ? older(mine) : undefined) : older(all)} empty={
        tab === 1 ? <Empty icon="users" title="Your feed starts here"><p>Follow people to see their posts, or see what everyone is saying.</p><button className="primary" onClick={() => setTab(3)}>See everyone</button></Empty>
          : !ready || (tab === 0 && !picked.length && store.list(isPost).length) ? <Waiting /> : <Empty icon="write" title="Nothing here yet"><p>Your servers don’t have any posts like this. You could write the first.</p></Empty>} />
    </Page>
  );
}

export function MediaPage() {
  useApp();
  const f: Filter = { kinds: [1, 20], limit: 150 };
  const ready = useLive([f]);
  return (
    <Page title="Photos and video">
      <Posts strangers posts={store.list((e) => (e.kind === 1 || e.kind === 20) && attachmentsOf(e).length > 0)} more={older(f)} empty={ready ? <Empty icon="media" title="No photos or video yet"><p>When people on your servers share them, they show up here.</p></Empty> : <Waiting />} />
    </Page>
  );
}

export function SavedPage() {
  useApp();
  const ids = list(LIST.saved).filter((t) => t[0] === 'e').map((t) => t[1]).reverse();
  ids.forEach(needPost);
  return (
    <Page title="Saved">
      <Posts posts={ids.flatMap((id) => store.posts.get(id) ?? [])} empty={<Empty icon="saved" title="Nothing saved"><p>Use the menu on a post to save it. Only you can see this list.</p></Empty>} />
    </Page>
  );
}

export function ActivityPage() {
  useApp();
  const { good, spam } = sift(activity());
  const items = good.slice(0, 80);
  useEffect(() => { seeActivity(); });
  return (
    <Page title="Activity">
      {items.map(row)}
      {!items.length && <Empty icon="bell" title="No activity yet"><p>Replies, reposts and likes on your posts show up here.</p></Empty>}
      {spam.length > 0 && <Folded what={`${count(spam.length, 'likely spam reply', 'likely spam replies')} hidden.`}>{spam.slice(0, 50).map(row)}</Folded>}
    </Page>
  );
}
function row(e: NostrEvent) {
        const target = e.kind === 1 ? e.id : e.kind === COMMENT ? threadStart(e) : e.tags.findLast((t) => t[0] === 'e' && isHex64(t[1]))?.[1] ?? e.id;
        const about = store.posts.get(target);
        return (
          <a key={e.id} className="line item" href={postLink(target)}>
            <span className="with"><Avatar id={e.pubkey} size={48} /><i className={e.kind === 7 ? 'mark red' : REPOSTS.includes(e.kind) ? 'mark green' : 'mark sky'}><Icon name={e.kind === 7 ? 'heart' : REPOSTS.includes(e.kind) ? 'repost' : 'reply'} size={13} filled /></i></span>
            <span><span><b>{nameOf(e.pubkey)}</b> {e.kind === 7 ? 'liked your post' : REPOSTS.includes(e.kind) ? 'reposted you' : e.kind === COMMENT ? 'commented' : replyingTo(e) ? 'replied' : 'mentioned you'} <span className="quiet"><Time at={e.created_at} /></span></span>
              <span className="quiet clip">{(e.kind === 1 || e.kind === COMMENT ? e.content : target === e.id ? '' : about?.content ?? '').slice(0, 140)}</span></span>
          </a>
        );
}

function Replies({ id, depth }: { id: string; depth: number }) {
  const { good, spam } = sift(store.repliesTo(id).filter((e) => !isHidden(e)).sort((a, b) => a.created_at - b.created_at));
  return <>{good.map((r) => <div key={r.id} className={depth && depth < 4 ? 'nested' : ''}><PostView e={r} />{depth < 12 && <Replies id={r.id} depth={depth + 1} />}</div>)}{spam.length > 0 && <Folded what={`${count(spam.length, 'likely spam reply', 'likely spam replies')} hidden.`}>{spam.slice(0, 50).map((r) => <PostView key={r.id} e={r} />)}</Folded>}</>;
}
export function ThreadPage({ code }: { code: string }) {
  useApp();
  const id = readId(code);
  const e = store.posts.get(id);
  const start = e ? threadStart(e) : id;
  const ready = useLive(id ? [{ ids: [...new Set([id, start])] }, ...aboutPosts([...new Set([id, start])]).map((f) => ({ ...f, limit: 400 }))] : null);
  const above: NostrEvent[] = [];
  for (let at = e && replyingTo(e); at && above.length < 20;) { needPost(at); const p = store.posts.get(at); if (!p || above.includes(p)) break; above.unshift(p); at = replyingTo(p); }
  if (!e) return <Page title="Post" back>{ready || !id ? <Empty title="This post isn’t on your servers"><p>It may have been deleted, or it’s on a server you don’t use.</p></Empty> : <Waiting />}</Page>;
  return <Page title="Post" back>{above.map((p) => <PostView key={p.id} e={p} />)}<PostView e={e} big /><Replies id={id} depth={0} /></Page>;
}

export function PersonPage({ code, edit = false }: { code: string; edit?: boolean }) {
  useApp();
  const id = readId(code);
  const f: Filter = { kinds: [1, 6, 16, 20, ...CLIPS], authors: [id], limit: 80 };
  const [tab, setTab] = useState(0);
  const ready = useLive(id ? [f, { kinds: [0, 3, 10002], authors: [id] }] : null);
  const [editing, setEditing] = useState(edit && app.me?.id === id);
  const [busy, run] = useBusy();
  if (!id) return <Page title="Profile" back><Empty title="That profile link isn’t right" /></Page>;
  const me = app.me?.id === id;
  const profile = store.profile(id);
  const following = follows().includes(id), muted = inList(LIST.muted, 'p', id);
  const followCount = store.current(3, id)?.tags.filter((t) => t[0] === 'p').length ?? 0;
  const clips = store.list((e) => e.pubkey === id && isClip(e));
  return (
    <Page title={nameOf(id)} back={!me}>
      <section className="person">
        <div className="row">
          <Avatar id={id} size={92} />
          <div className="row push">
            {me ? <><button className="plain" onClick={() => setEditing(true)}><Icon name="write" size={18} />Edit profile</button><a className="plain phone" href="#/activity">Activity</a><a className="plain phone" href="#/servers">Servers</a><a className="plain phone" href="#/filters">Settings</a></> : <>
              <a className="plain" href={app.me ? `#/messages/${npubEncode(id)}` : '#/welcome'}><Icon name="mail" size={19} />Message</a>
              <button className={following ? 'plain' : 'primary'} disabled={busy} onClick={() => needAccount() && run(() => attempt(() => setFollow(id, !following)))}><Icon name={following ? 'check' : 'plus'} size={18} />{following ? 'Following' : 'Follow'}</button></>}
          </div>
        </div>
        {profile?.about && <p className="words"><Text text={profile.about} /></p>}
        <div className="row quiet"><button className="link" title="Copy the full ID" onClick={() => attempt(async () => { await navigator.clipboard.writeText(npubEncode(id)); notify('ID copied.'); })}>{shortId(id)}</button>{followCount > 0 && <span>Follows {followCount.toLocaleString()}</span>}</div>
        {muted && <p className="card">You muted this person. <button className="link" onClick={() => attempt(() => setInList(LIST.muted, 'p', id, false))}>Unmute</button></p>}
      </section>
      {clips.length > 0 && <Tabs items={['Posts', `Clips (${clips.length})`]} now={tab} pick={setTab} />}
      {tab === 1 && clips.length > 0 ? <div className="clip-grid">{clips.map((e) => <ClipCard key={e.id} e={e} />)}</div> : <Posts posts={store.list((e) => e.pubkey === id && [1, 6, 16, 20].includes(e.kind) && !(e.kind === 1 && replyingTo(e)))} more={older(f)} empty={ready ? <Empty title={me ? 'You haven’t posted yet' : 'No posts here'}>{!me && <p>Your servers don’t have posts from this person. They may be on other servers.</p>}</Empty> : <Waiting />} />}
      {editing && <EditProfile close={() => setEditing(false)} />}
    </Page>
  );
}

function EditProfile({ close }: { close: () => void }) {
  const old = store.profile(app.me!.id) ?? { name: '', about: '', picture: '' };
  const [name, setName] = useState(old.name), [about, setAbout] = useState(old.about), [picture, setPicture] = useState(old.picture);
  const [busy, run] = useBusy();
  return (
    <Dialog title="Edit profile" close={close}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { if (await attempt(() => setProfile({ name: name.trim(), about: about.trim(), picture }))) close(); }); }}>
        <label className="row photo-pick">{picture ? <img src={picture} alt="" /> : <Avatar id={app.me!.id} size={64} />}<span>Change photo</span>
          <input id="profile-photo" type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) run(() => attempt(async () => setPicture((await addFile(await prepare(file))).url))); }} /></label>
        <label>Name<input id="profile-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>About you<textarea id="profile-about" rows={4} maxLength={1000} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </Dialog>
  );
}

export function SearchPage({ text }: { text: string }) {
  useApp();
  const id = readId(text.replace(/^nostr:/, ''));
  useEffect(() => { if (id) location.replace(text.includes('note1') || text.includes('nevent1') ? `#/post/${text}` : `#/person/${text}`); }, [id]);
  const tag = text.startsWith('#') ? text.slice(1).toLowerCase() : '';
  const ready = useLive(!text || id || endangersChildren(text) ? null : tag ? [{ kinds: [1, 20, ...CLIPS], '#t': [tag], limit: 80 }] : [{ kinds: [0], search: text, limit: 20 }, { kinds: [1, 20, ...CLIPS], search: text, limit: 60 }]);
  const words = text.toLowerCase().split(/\s+/);
  const has = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const people = tag || !text ? [] : store.list((e) => e.kind === 0 && has(store.profile(e.pubkey)?.name ?? '')).slice(0, 8);
  const posts = text && !endangersChildren(text) ? store.list((e) => !endangersChildren(e.content) && (e.kind === 1 || e.kind === 20 || isClip(e)) && (tag ? e.tags.some((t) => t[0] === 't' && t[1].toLowerCase() === tag) : has(e.content))) : [];
  return (
    <Page title={text || 'Search'} back>
      <div className="phone-block"><Search /></div>
      {people.map((e) => <div className="line item" key={e.pubkey}><Avatar id={e.pubkey} size={42} /><span><Name id={e.pubkey} /><span className="quiet clip">{store.profile(e.pubkey)?.about}</span></span></div>)}
      <Posts strangers posts={posts} empty={people.length ? null : ready ? <Empty icon="search" title="No matches"><p>Search looks at the servers you use. Not every server supports it.</p></Empty> : <Waiting />} />
    </Page>
  );
}
