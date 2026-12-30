import { useState } from 'react';
import { isHex64, type NostrEvent } from '../../shared/protocol.ts';
import { endangersChildren, isUnsafe } from '../../shared/safety.ts';
import { app, attempt, follows, inList, isHidden, notify, LIST, list, needPost, net, publish, setInList, store, useApp } from './app-state.ts';
import { openCompose } from './Compose.tsx';
import { readId, useLive } from './Pages.tsx';
import { needAccount, Posts } from './Post.tsx';
import { soundsAdult } from './media.ts';
import { Badge, Dialog, Empty, Icon, Name, Page, Tile, useBusy, Waiting } from './ui.tsx';

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export function channelInfo(id: string) {
  needPost(id);
  const e = store.posts.get(id);
  let raw: any = {};
  try { raw = JSON.parse(e?.content ?? '{}') ?? {}; } catch { /* shown as unnamed */ }
  return { owner: e?.pubkey ?? '', name: words(raw.name, 80) || 'Unnamed channel', about: words(raw.about, 500), ownerOnly: raw.posting === 'owner', found: e?.kind === 40 && !isUnsafe(e) };
}

const Row = ({ id }: { id: string }) => {
  const c = channelInfo(id);
  return <a className="line item" href={`#/channel/${id}`}><Badge square size={52} seed={id} name={c.name} /><span><b className="row">{c.name}<Icon name={c.ownerOnly ? 'channels' : 'users'} size={16} filled /></b><span className="quiet clip">{c.about || (c.ownerOnly ? 'Broadcast channel' : 'Open group')}</span></span></a>;
};

export function ChannelsPage() {
  useApp();
  const [making, setMaking] = useState(false);
  const [text, setText] = useState('');
  const find = text.trim().toLowerCase(), finding = find.length > 2 && !endangersChildren(find);
  const people = follows();
  const ready = useLive([{ kinds: [40], limit: 100 }, ...(people.length ? [{ kinds: [40, 42], authors: people.slice(0, 500), limit: 300 }] : [])]);
  useLive(finding ? [{ kinds: [40], search: find, limit: 50 }] : null);
  const mine = list(LIST.channels).filter((t) => t[0] === 'e').map((t) => t[1]);
  // Anyone can make a channel about anything, so the app never suggests one from a stranger. People can still search or follow a link.
  const friendly = new Set(store.list((e) => (e.kind === 40 || e.kind === 42) && people.includes(e.pubkey)).flatMap((e) => (e.kind === 40 ? e.id : (e.tags.find((t) => t[0] === 'e' && t[3] === 'root') ?? e.tags.find((t) => t[0] === 'e'))?.[1]) ?? []).filter(isHex64));
  friendly.forEach(needPost);
  const open = (e: NostrEvent) => { if (e.kind !== 40 || isHidden(e)) return false; const c = channelInfo(e.id); return c.name !== 'Unnamed channel' && !(app.prefs.hideSensitive && soundsAdult(`${c.name} ${c.about}`)); };
  const known = store.list((e) => friendly.has(e.id) && !mine.includes(e.id) && open(e));
  const found = finding ? store.list((e) => open(e) && channelInfo(e.id).name.toLowerCase().includes(find)).slice(0, 40) : [];
  const rows = (title: string, ids: string[]) => ids.length > 0 && <><h2 className="section">{title}</h2>{ids.map((id) => <Row key={id} id={id} />)}</>;
  return (
    <Page title="Channels" action={<button className="plain" onClick={() => needAccount() && setMaking(true)}><Icon name="plus" size={18} />New channel</button>}>
      <div className="search find"><Icon name="search" size={20} /><input id="find-channel" type="search" aria-label="Find a channel by name" placeholder="Find a channel by name" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {find.length > 2 ? rows('On your servers', found.map((e) => e.id)) || <Empty icon="search" title="No channels with that name"><p>Try another word, or open a link someone sent you.</p></Empty> : <>
        {rows('Your channels', mine)}
        {rows('From people you follow', known.map((e) => e.id))}
        {!mine.length && !known.length && ready && <Empty icon="channels" title="Find your channels"><p>Channels from people you follow show up here. To find others, search by name.</p></Empty>}</>}
      {making && <NewChannel close={() => setMaking(false)} />}
    </Page>
  );
}

function NewChannel({ close }: { close: () => void }) {
  const [name, setName] = useState(''), [about, setAbout] = useState(''), [who, setWho] = useState('owner');
  const [busy, run] = useBusy();
  const make = () => run(async () => {
    if (!await attempt(async () => {
      const e = await publish(40, JSON.stringify({ name: name.trim(), about: about.trim(), picture: '', posting: who }));
      await setInList(LIST.channels, 'e', e.id, true);
      location.hash = `#/channel/${e.id}`;
    })) return;
    close();
  });
  return (
    <Dialog title="New channel" close={close}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <label>Name<input id="channel-name" required autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>What it’s about<textarea id="channel-about" rows={3} maxLength={500} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <fieldset><legend className="row"><Tile icon="users" tone="orange" size={26} />Who can post</legend>
          <label className="check"><input type="radio" name="who" checked={who === 'owner'} onChange={() => setWho('owner')} />Only me</label>
          <label className="check"><input type="radio" name="who" checked={who === 'everyone'} onChange={() => setWho('everyone')} />Everyone</label></fieldset>
        <p className="hint">Channels are public. Anyone can read them, including people without an account.</p>
        <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create channel'}</button>
      </form>
    </Dialog>
  );
}

export function ChannelPage({ code }: { code: string }) {
  useApp();
  const id = readId(code);
  const ready = useLive(id ? [{ ids: [id] }, { kinds: [42], '#e': [id], limit: 100 }] : null);
  const [busy, run] = useBusy();
  const c = channelInfo(id);
  if (!c.found) return <Page title="Channel" back>{ready ? <Empty icon="channels" title="This channel isn’t on your servers" /> : <Waiting />}</Page>;
  const joined = inList(LIST.channels, 'e', id);
  const canPost = !c.ownerOnly || c.owner === app.me?.id;
  return (
    <Page title={c.name} back action={<button className={joined ? 'plain' : 'primary'} disabled={busy} onClick={() => needAccount() && run(() => attempt(() => setInList(LIST.channels, 'e', id, !joined)))}><Icon name={joined ? 'check' : 'plus'} size={18} />{joined ? 'Following' : 'Follow'}</button>}>
      <section className="person">
        <Badge square size={72} seed={id} name={c.name} />
        {c.about && <p className="words">{c.about}</p>}
        <p className="quiet">{c.ownerOnly ? 'Public channel by ' : 'Open group started by '}<Name id={c.owner} />{c.owner !== app.me?.id && <> · <button className="link" onClick={() => needAccount() && attempt(async () => {
          const why = prompt('What’s wrong with this channel? Server owners will see your report, and it’s public.');
          if (why) { await publish(1984, why, [['e', id, 'other'], ['p', c.owner]]); notify('Reported to the owners of your servers.'); }
        })}>Report</button></>}</p>
        {canPost && <button className="fake-input" onClick={() => needAccount() && openCompose({ channel: { id, name: c.name } })}><Icon name="write" size={20} />Post to {c.name}</button>}
      </section>
      <Posts strangers={!c.ownerOnly} posts={store.list((e) => e.kind === 42 && e.tags.some((t) => t[0] === 'e' && t[1] === id) && (!c.ownerOnly || e.pubkey === c.owner))}
        more={(before) => net.query([{ kinds: [42], '#e': [id], until: before - 1, limit: 50 }], (e) => { store.add(e); })} empty={ready ? <Empty icon="channels" title="Nothing posted yet" /> : <Waiting />} />
    </Page>
  );
}
