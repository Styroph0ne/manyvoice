import { useEffect, useRef, useState } from 'react';
import { addFile, app, attempt, net, notify, publish } from './app-state.ts';
import { sent } from './feel.tsx';
import { prepare, toTag, type Ready } from './media.ts';
import { postLink } from './Post.tsx';
import { Icon, Tile } from './ui.tsx';

const LONGEST = 180;
export function NewClip({ done }: { done: () => void }) {
  const [clip, setClip] = useState<Ready | null>(null);
  const [text, setText] = useState('');
  const [moment, setMoment] = useState(0);
  const [sensitive, setSensitive] = useState(false);
  const [stage, setStage] = useState('');
  const picker = useRef<HTMLInputElement>(null), video = useRef<HTMLVideoElement>(null);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.preview); }, [clip]);

  const pick = (file?: File) => { if (file) { setStage('Opening…'); attempt(async () => {
    if (!file.type.startsWith('video/')) throw new Error('Choose a video for a clip.');
    const ready = await prepare(file);
    if ((ready.seconds ?? 0) > LONGEST + 1) { URL.revokeObjectURL(ready.preview); throw new Error('Clips can be up to 3 minutes. Shorten it first, or add it to a normal post.'); }
    setClip(ready);
    setMoment(Math.min(1, (ready.seconds ?? 0) / 3));
  }).then(() => setStage('')); } };
  useEffect(() => { if (video.current) video.current.currentTime = moment; }, [moment, clip]);

  /** Saves the chosen moment as the still picture people see before the clip plays. */
  const still = async (): Promise<Ready> => {
    const v = video.current!;
    if (v.seeking || v.readyState < 2) await new Promise<void>((ok) => { v.addEventListener('seeked', () => ok(), { once: true }); setTimeout(ok, 3000); });
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(v.videoWidth * scale), height: Math.round(v.videoHeight * scale) });
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    const file = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
    if (!file) throw new Error('The cover couldn’t be made. Try another moment.');
    return { file, type: 'image/jpeg', width: c.width, height: c.height, preview: '' };
  };
  const send = async () => {
    setStage('Uploading…');
    let id = '';
    const ok = await attempt(async () => {
      const [cover, movie] = await Promise.all([still().then((s) => addFile(s)), addFile(clip!)]);
      setStage('Posting…');
      const tags = [...new Set([...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase()))].map((t) => ['t', t]);
      const title = text.replace(/#[\p{L}\p{N}_]+/gu, '').trim().split('\n')[0].slice(0, 80);
      const e = await publish(22, text.trim(), [['title', title], toTag({ ...movie, covers: [cover.url, ...cover.spares], seconds: clip!.seconds }), ...tags, ...(sensitive ? [['content-warning', '']] : [])]);
      id = e.id;
      const copies = [...(net.seenOn.get(e.id) ?? [])].filter((u) => net.links.has(u)).length;
      if (copies) notify(`Posted. Copied to ${copies} of your ${app.servers.length} servers.`);
    });
    setStage('');
    if (ok) { done(); sent(); location.hash = postLink(id); }
  };

  return (
    <form className="compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <input ref={picker} id="clip-file" type="file" hidden accept="video/*" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {!clip ? <button type="button" className="drop" disabled={!!stage} onClick={() => picker.current!.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
        <Tile icon="clips" tone="pink" size={64} /><b>{stage || 'Choose a video'}</b><span className="quiet">Up to 3 minutes. Tall videos look best.</span></button> : (
        <div className="making">
          <div><video ref={video} src={clip.preview} muted playsInline preload="auto" />{!!clip.seconds && <label className="quiet">Cover<input id="clip-cover" type="range" min={0} max={Math.max(0, clip.seconds - 0.1)} step={0.05} value={moment} onChange={(e) => setMoment(Number(e.target.value))} /></label>}</div>
          <textarea id="clip-text" autoFocus maxLength={2000} aria-label="Caption" placeholder="What’s it about? Add tags like #cooking so the right people find it." value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      )}
      {clip?.mayTellPlace && <p className="hint">We couldn’t remove hidden details from this kind of file. It may include where it was filmed. MP4 and MOV files are cleaned.</p>}
      {clip && <div className="row"><button type="button" className="link" onClick={() => setClip(null)}>Choose another</button>
        <label className="check"><input id="clip-sensitive" type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />Sensitive</label>
        <button className="primary push" disabled={!!stage}>{stage || <>Post clip<Icon name="send" size={19} filled /></>}</button></div>}
      <p className="hint">Clips are public and signed by you. Deleting can’t guarantee every copy disappears.</p>
    </form>
  );
}
