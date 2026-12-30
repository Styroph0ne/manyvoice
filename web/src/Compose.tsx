import { useEffect, useRef, useState } from 'react';
import type { NostrEvent } from '../../shared/protocol.ts';
import { addFile, app, attempt, net, notify, publish, store, useApp } from './app-state.ts';
import { sent } from './feel.tsx';
import { prepare, toTag, type Attachment, type Ready } from './media.ts';
import { NewClip } from './NewClip.tsx';
import { commentTags, threadStart } from './store.ts';
import { reacted } from './taste.ts';
import { Avatar, Dialog, Icon, nameOf, Tabs } from './ui.tsx';

type Target = { reply?: NostrEvent; channel?: { id: string; name: string }; clip?: boolean; text?: string };
let target: Target | null = null;
export function openCompose(t: Target = {}) { target = t; store.touch(); }

export function ComposeDialog() {
  useApp();
  if (!target || !app.me) return null;
  const close = () => { target = null; store.touch(); };
  if (!target.reply && !target.channel) return <Create clip={!!target.clip} text={target.text} close={close} />;
  return <Dialog title={target.reply ? `Reply to ${nameOf(target.reply.pubkey)}` : target.channel!.name} close={close}><Compose target={target} done={close} /></Dialog>;
}
function Create({ clip, text, close }: { clip: boolean; text?: string; close: () => void }) {
  const [tab, setTab] = useState(clip ? 1 : 0);
  return <Dialog title="Create" close={close}><Tabs items={['Post', 'Clip']} now={tab} pick={setTab} /><div className="create">{tab ? <NewClip done={close} /> : <Compose target={{ text }} done={close} />}</div></Dialog>;
}

function tagsFor({ reply, channel }: Target): string[][] {
  if (channel) return [['e', channel.id, '', 'root']];
  if (!reply) return [];
  if (reply.kind !== 1) return commentTags(reply);
  const start = threadStart(reply);
  const people = new Set([reply.pubkey, ...reply.tags.filter((t) => t[0] === 'p').map((t) => t[1])]);
  people.delete(app.me!.id);
  return [['e', start, '', 'root'], ...(start === reply.id ? [] : [['e', reply.id, '', 'reply']]), ...[...people].map((p) => ['p', p])];
}

const LIMIT = 5000;
function Compose({ target, done }: { target: Target; done: () => void }) {
  const [text, setText] = useState(target.text ?? '');
  const [files, setFiles] = useState<(Ready & { alt: string })[]>([]);
  const [sensitive, setSensitive] = useState(false);
  const [stage, setStage] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const kept = useRef(files);
  kept.current = files;
  useEffect(() => () => kept.current.forEach((f) => URL.revokeObjectURL(f.preview)), []);

  const add = (list: FileList | null) => attempt(async () => { for (const f of [...(list ?? [])].slice(0, 4 - files.length)) { const r = await prepare(f); setFiles((all) => [...all, { ...r, alt: '' }]); } });
  const send = async () => {
    setStage(files.length ? 'Uploading…' : 'Posting…');
    const ok = await attempt(async () => {
      const uploaded: Attachment[] = [];
      for (const f of files) uploaded.push(await addFile(f, f.alt.trim()));
      setStage('Posting…');
      const content = [text.trim(), ...uploaded.map((a) => a.url)].filter(Boolean).join('\n');
      const words = [...new Set([...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase()))].map((w) => ['t', w]);
      const e = await publish(target.channel ? 42 : target.reply && target.reply.kind !== 1 ? 1111 : 1, content, [...tagsFor(target), ...words, ...uploaded.map(toTag), ...(sensitive ? [['content-warning', '']] : [])]);
      if (target.reply) reacted(target.reply, 'reply');
      const copies = [...(net.seenOn.get(e.id) ?? [])].filter((u) => net.links.has(u)).length;
      if (copies) notify(`Posted. Copied to ${copies} of your ${app.servers.length} servers.`);
    });
    setStage('');
    if (ok) { done(); sent(); }
  };
  const left = LIMIT - text.length;
  return (
    <form className="compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <div className="row top">
        <Avatar id={app.me!.id} />
        <textarea id="post-text" autoFocus rows={5} maxLength={LIMIT} aria-label="What you want to say" placeholder={target.reply ? 'Write your reply' : 'What do you want to say?'} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form!.requestSubmit(); }} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }} />
      </div>
      {files.map((f, i) => (
        <div className="row attached" key={f.preview}>
          {f.type.startsWith('video/') ? <video src={f.preview} muted /> : <img src={f.preview} alt="" />}
          <input aria-label="Describe this for people who can’t see it" placeholder="Describe it for people who can’t see it" value={f.alt} onChange={(e) => setFiles(files.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} />
          <button type="button" className="icon" aria-label="Remove" onClick={() => { URL.revokeObjectURL(f.preview); setFiles(files.filter((_, j) => j !== i)); }}><Icon name="close" /></button>
        </div>
      ))}
      {files.some((f) => f.mayTellPlace) && <p className="hint">We couldn’t remove hidden details from this kind of video. It may include where it was filmed. MP4 and MOV files are cleaned.</p>}
      <div className="row">
        <input ref={picker} id="post-files" type="file" hidden multiple accept="image/*,video/*" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        <button type="button" className="icon accent" aria-label="Add photos or video" disabled={files.length >= 4} onClick={() => picker.current!.click()}><Icon name="photo" size={26} /></button>
        <label className="check"><input id="post-sensitive" type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />Sensitive</label>
        <span className="quiet push">{left < 500 ? `${left} left` : ''}</span>
        <button className="primary" disabled={!!stage || (!text.trim() && !files.length)}>{stage || <>{target.reply ? 'Reply' : 'Post'}<Icon name="send" size={19} filled /></>}</button>
      </div>
      <p className="hint">Posts are public and signed by you. Deleting can’t guarantee every copy disappears.</p>
    </form>
  );
}
