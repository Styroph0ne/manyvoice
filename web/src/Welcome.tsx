import { useMemo, useState } from 'react';
import { hasExtension, newWords, readSecret, secretFromWords } from './account.ts';
import { attempt, createAccount, signInWith, signInWithExtension, useApp } from './app-state.ts';
import { Page, Tabs, useBusy } from './ui.tsx';

const Password = ({ value, set }: { value: string; set: (v: string) => void }) => (
  <label>Password for this device (recommended)<input id="new-password" type="password" autoComplete="new-password" value={value} onChange={(e) => set(e.target.value)} />
    <span className="hint">Locks the app here, so someone with your phone or computer can’t open your account. It can’t be reset. If you forget it, use your recovery words.</span></label>
);
const breathe = () => new Promise((r) => setTimeout(r, 30));

export function WelcomePage() {
  useApp();
  const [tab, setTab] = useState(0);
  return <Page title="Join Manyvoice"><Tabs items={['New account', 'I have an account']} now={tab} pick={setTab} />{tab ? <SignIn /> : <Create />}</Page>;
}

function Create() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(''), [password, setPassword] = useState(''), [safe, setSafe] = useState(false);
  const words = useMemo(newWords, []);
  const [busy, run] = useBusy();
  if (step === 0) return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); setStep(1); }}>
      <p>No email, no phone number, and no company that can close your account. You only need a name, and it doesn’t have to be your real one.</p>
      <label>Name<input id="new-name" required autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button className="primary" disabled={!name.trim()}>Continue</button>
    </form>
  );
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await breathe(); if (await attempt(() => createAccount(secretFromWords(words), name.trim(), password))) location.hash = '#/hello'; }); }}>
      <h2>Write down your 12 recovery words</h2>
      <p>These words are your account. Keep them on paper, in order. Anyone who has them can post as you, and nobody can give them back to you if they’re lost.</p>
      <ol className="recovery">{words.split(' ').map((w, i) => <li key={i}>{w}</li>)}</ol>
      <Password value={password} set={setPassword} />
      <label className="check"><input id="words-safe" type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} />I’ve written the words down somewhere safe</label>
      <button className="primary" disabled={!safe || busy}>{busy ? 'Creating…' : 'Create account'}</button>
    </form>
  );
}

function SignIn() {
  const [secret, setSecret] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState('');
  const [busy, run] = useBusy();
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); setError(''); run(async () => {
      await breathe();
      let key: Uint8Array;
      try { key = readSecret(secret); } catch (x) { return setError((x as Error).message); }
      if (await attempt(() => signInWith(key, password))) location.hash = '#/';
    }); }}>
      <p>Use your recovery words, or the secret key (nsec) from any Nostr app. They stay on this device.</p>
      <label>Recovery words or secret key<textarea id="sign-in-secret" rows={3} required autoComplete="off" autoCapitalize="none" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <Password value={password} set={setPassword} />
      <button className="primary" disabled={busy || !secret.trim()}>{busy ? 'Signing in…' : 'Sign in'}</button>
      {hasExtension() && <button type="button" className="plain" disabled={busy} onClick={() => run(async () => { if (await attempt(signInWithExtension)) location.hash = '#/'; })}>Use my signing extension</button>}
    </form>
  );
}
