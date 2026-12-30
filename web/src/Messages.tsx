import { npubEncode } from 'nostr-tools/nip19';
import { useEffect, useRef, useState } from 'react';
import { app, attempt, conversations, inboxOf, LIST, markRead, notify, sendLetter, setInList, useApp } from './app-state.ts';
import { sent } from './feel.tsx';
import { letterIsSpam } from './guard.ts';
import { readId } from './Pages.tsx';
import { Text } from './Post.tsx';
import { Avatar, count, Empty, Folded, Icon, nameOf, Page, Tabs, Time, useBusy } from './ui.tsx';

export function MessagesPage() {
  useApp();
  const [tab, setTab] = useState(0);
  const [to, setTo] = useState('');
  if (!app.me) return <Page title="Messages"><Empty icon="lock" title="Private messages need an account"><a className="primary" href="#/welcome">Create an account</a></Empty></Page>;
  const all = conversations().map((c) => ({ ...c, spam: !c.known && letterIsSpam(c.peer, c.letters.map((l) => l.text)) }));
  const shown = all.filter((c) => c.known === (tab === 0) && !c.spam), spam = all.filter((c) => c.spam);
  const requests = all.filter((c) => !c.known && !c.spam).length;
  const start = () => { const id = readId(to.trim()); id ? (location.hash = `#/messages/${npubEncode(id)}`) : notify('Paste the person’s ID, which starts with npub1. It’s on their profile.'); };
  return (
    <Page title="Messages">
      <Tabs items={['Chats', `Requests${requests ? ` (${requests})` : ''}`]} now={tab} pick={setTab} />
      <form className="row pad" onSubmit={(e) => { e.preventDefault(); start(); }}><input id="message-to" className="grow" aria-label="Start a chat with" placeholder="Paste an ID to start a chat" value={to} onChange={(e) => setTo(e.target.value)} /><button className="plain" disabled={!to.trim()}>Start</button></form>
      {shown.map(line)}
      {!shown.length && (tab === 0
        ? <Empty icon="mail" title="No messages yet"><p>Messages are encrypted. Only you and the other person can read them.</p></Empty>
        : <Empty icon="mail" title="No requests"><p>Messages from people you don’t follow wait here.</p></Empty>)}
      {tab === 1 && spam.length > 0 && <Folded what={`${count(spam.length, 'likely spam message')} hidden.`}>{spam.map(line)}</Folded>}
    </Page>
  );
}
const line = (c: ReturnType<typeof conversations>[number]) => (
        <a className="line item" key={c.peer} href={`#/messages/${npubEncode(c.peer)}`}>
          <Avatar id={c.peer} size={52} />
          <span><span className="row"><b>{nameOf(c.peer)}</b><span className="quiet push"><Time at={c.last.at} /></span></span><span className="quiet clip">{c.last.from === app.me!.id ? 'You: ' : ''}{c.last.text}</span></span>
          {c.unread > 0 && <b className="count" key={c.unread}>{c.unread}</b>}
        </a>
);

export function ChatPage({ code }: { code: string }) {
  useApp();
  const peer = readId(code);
  const [text, setText] = useState('');
  const [busy, run] = useBusy();
  const [ready, setReady] = useState<boolean | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const chat = conversations().find((c) => c.peer === peer);
  const n = chat?.letters.length ?? 0;
  const [before] = useState(n); // only messages that arrive while you're here pop in
  useEffect(() => { markRead(peer); end.current?.scrollIntoView({ block: 'end' }); }, [n]);
  useEffect(() => { let live = true; if (peer && app.me) inboxOf(peer).then((i) => { if (live) setReady(i.length > 0); }); return () => { live = false; }; }, [peer]);
  if (!app.me || !peer) return <Page title="Messages" back><Empty title={peer ? 'Private messages need an account' : 'That link isn’t right'} /></Page>;
  const send = () => run(async () => { const words = text.trim(); if (words && await attempt(() => sendLetter(peer, words))) { setText(''); sent(); } });
  return (
    <div className="chat">
      <Page title={<a className="name" href={`#/person/${npubEncode(peer)}`}>{nameOf(peer)}</a>} back action={chat && !chat.known ? <button className="plain" onClick={() => attempt(async () => { await setInList(LIST.muted, 'p', peer, true); history.back(); })}>Mute</button> : undefined}>
        <p className="lock"><Icon name="lock" size={16} filled />{peer === app.me.id ? 'Notes to yourself. Only you can read them.' : `Only you and ${nameOf(peer)} can read this`}</p>
        <div className="letters">
          {chat?.letters.map((l, i) => {
            const last = chat.letters[i - 1], next = chat.letters[i + 1], gap = !i || l.at - last.at > 3600;
            const ends = !next || next.from !== l.from || next.at - l.at > 3600; // only the last bubble in a run gets a tail
            return <div key={l.id} className={`${l.from === app.me!.id ? 'mine' : ''} ${ends ? 'ends' : ''} ${i >= before ? 'fresh' : ''}`}>{gap && <p className="quiet when"><Time at={l.at} /></p>}<p className="bubble"><Text text={l.text} /><time dateTime={new Date(l.at * 1000).toISOString()}>{new Date(l.at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></p></div>;
          })}
          <div ref={end} />
        </div>
        {ready === false && !chat ? <p className="card">{nameOf(peer)} hasn’t set up private messages on any server you use, so there’s nowhere safe to deliver one.</p> : (
          <form className="row send" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <textarea id="message-text" rows={1} maxLength={8000} aria-label="Your message" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) send(); } }} />
            <button className="primary round" aria-label={busy ? 'Sending' : 'Send'} disabled={busy || !text.trim()}><Icon name="send" size={24} filled /></button>
          </form>
        )}
      </Page>
    </div>
  );
}
