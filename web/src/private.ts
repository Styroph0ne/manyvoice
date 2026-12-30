import * as nip44 from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getEventHash, verifyEvent } from 'nostr-tools/pure';
import { PRIVATE_MESSAGE, type NostrEvent } from '../../shared/protocol.ts';
import type { Account } from './account.ts';

/** A message between two people, once opened. `peer` is the other person. */
export type Letter = { id: string; from: string; peer: string; text: string; at: number };
type Rumor = { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string };

const now = () => Math.floor(Date.now() / 1000);
/** Outer dates are moved up to two days back, so servers can't tell when people really talk. */
const blurredTime = () => now() - Math.floor(Math.random() * 172800);

export function write(from: string, to: string, text: string): Rumor {
  const letter = { pubkey: from, kind: 14, created_at: now(), tags: [['p', to]], content: text };
  return { ...letter, id: getEventHash(letter) };
}

/** Seals a letter for one reader, then wraps it with a throwaway key so servers can't see who sent it (NIP-17, NIP-59). */
export async function wrap(me: Account, letter: Rumor, reader: string): Promise<NostrEvent> {
  const seal = await me.sign({ kind: 13, content: await me.seal(reader, JSON.stringify(letter)), created_at: blurredTime(), tags: [] });
  const throwaway = generateSecretKey();
  const content = nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(throwaway, reader));
  return finalizeEvent({ kind: PRIVATE_MESSAGE, content, created_at: blurredTime(), tags: [['p', reader]] }, throwaway) as NostrEvent;
}

/** Opens a wrapped letter, or returns null if it's damaged, forged or something this app can't show. */
export async function unwrap(me: Account, wrapped: NostrEvent): Promise<Letter | null> {
  try {
    const seal = JSON.parse(await me.open(wrapped.pubkey, wrapped.content)) as NostrEvent;
    if (seal.kind !== 13 || !verifyEvent(seal)) return null;
    const letter = JSON.parse(await me.open(seal.pubkey, seal.content)) as Rumor;
    if (letter.pubkey !== seal.pubkey) return null; // someone pretending to be another person
    if (letter.kind !== 14 || typeof letter.content !== 'string') return null;
    const others = [...new Set([letter.pubkey, ...letter.tags.filter((t) => t[0] === 'p').map((t) => t[1])])].filter((p) => p !== me.id);
    if (others.length > 1) return null; // group chats aren't supported yet
    return { id: getEventHash(letter), from: letter.pubkey, peer: others[0] ?? me.id, text: letter.content, at: letter.created_at };
  } catch { return null; }
}
