import * as nip06 from 'nostr-tools/nip06';
import { decode } from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import * as nip49 from 'nostr-tools/nip49';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import type { NostrEvent } from '../../shared/protocol.ts';
import type { SignFn } from './net.ts';

/** The person using the app. Their secret key never leaves the device. */
export type Account = { id: string; sign: SignFn; seal: (to: string, text: string) => Promise<string>; open: (from: string, sealed: string) => Promise<string> };
export type Saved = { how: 'open'; secret: string; id: string } | { how: 'locked'; locked: string; id: string } | { how: 'extension'; id: string };

export function fromSecret(secret: Uint8Array): Account {
  return {
    id: getPublicKey(secret),
    sign: async (e) => finalizeEvent(e, secret) as NostrEvent,
    seal: async (to, text) => nip44.encrypt(text, nip44.getConversationKey(secret, to)),
    open: async (from, sealed) => nip44.decrypt(sealed, nip44.getConversationKey(secret, from)),
  };
}

export const newWords = () => nip06.generateSeedWords();
export const secretFromWords = (words: string) => nip06.privateKeyFromSeedWords(words);

/** Understands recovery words or a Nostr secret key. */
export function readSecret(text: string): Uint8Array {
  const t = text.trim();
  if (t.startsWith('nsec1')) { const d = decode(t); if (d.type === 'nsec') return d.data; }
  const words = t.toLowerCase().split(/\s+/).join(' ');
  if (words.split(' ').length >= 12 && nip06.validateWords(words)) return secretFromWords(words);
  throw new Error('That isn’t a set of recovery words or a secret key (nsec) we recognize. Check the spelling and order.');
}

export function keep(secret: Uint8Array, password: string): Saved {
  const id = getPublicKey(secret);
  return password ? { how: 'locked', id, locked: nip49.encrypt(secret, password, 16) } : { how: 'open', id, secret: bytesToHex(secret) };
}
export const reopen = (saved: Extract<Saved, { how: 'open' }>) => fromSecret(hexToBytes(saved.secret));
export function unlock(saved: Extract<Saved, { how: 'locked' }>, password: string): Account {
  try { return fromSecret(nip49.decrypt(saved.locked, password)); } catch { throw new Error('That password didn’t work. Try again.'); }
}

type Extension = { getPublicKey(): Promise<string>; signEvent: SignFn; nip44?: { encrypt(to: string, text: string): Promise<string>; decrypt(from: string, sealed: string): Promise<string> } };
const extension = () => (globalThis as { nostr?: Extension }).nostr;
export const hasExtension = () => !!extension();
export async function fromExtension(): Promise<Account> {
  const x = extension();
  if (!x) throw new Error('No signing extension was found in this browser.');
  const missing = () => { throw new Error('Your signing extension doesn’t support private messages.'); };
  return { id: await x.getPublicKey(), sign: (e) => x.signEvent(e), seal: async (to, text) => x.nip44?.encrypt(to, text) ?? missing(), open: async (from, sealed) => x.nip44?.decrypt(from, sealed) ?? missing() };
}
