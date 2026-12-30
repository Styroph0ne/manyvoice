/** Shapes and rules from the Nostr specification (NIP-01) shared by the server's parts. */
export type NostrEvent = {
  id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string;
};
export type Filter = {
  ids?: string[]; authors?: string[]; kinds?: number[]; since?: number; until?: number; limit?: number; search?: string;
  [tag: `#${string}`]: string[] | undefined;
};

/** Videos (NIP-71): normal and short, then the same two in a form that can be edited after posting. */
export const CLIPS = [21, 22, 34235, 34236];
export const SHORT_CLIPS = [22, 34236];
export const COMMENT = 1111;
export const REPOSTS = [6, 16];
export const PRIVATE_MESSAGE = 1059;
export const DELETION = 5;
export const SIGN_IN = 22242;

const HEX64 = /^[0-9a-f]{64}$/;
export const isHex64 = (s: unknown): s is string => typeof s === 'string' && HEX64.test(s);
export const isReplaceable = (k: number) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
export const isAddressable = (k: number) => k >= 30000 && k < 40000;
export const isTemporary = (k: number) => k >= 20000 && k < 30000;
/** The lasting name of a post that can be edited. Its ID changes with every edit, but this doesn't. */
export const addressOf = (e: NostrEvent) => (isAddressable(e.kind) ? `${e.kind}:${e.pubkey}:${tagValue(e, 'd') ?? ''}` : null);
export const tagValue = (e: { tags: string[][] }, name: string) => e.tags.find((t) => t[0] === name)?.[1];
export const now = () => Math.floor(Date.now() / 1000);

export function isWellFormed(e: any): e is NostrEvent {
  return !!e && typeof e === 'object' && isHex64(e.id) && isHex64(e.pubkey)
    && typeof e.sig === 'string' && /^[0-9a-f]{128}$/.test(e.sig)
    && Number.isInteger(e.created_at) && e.created_at >= 0
    && Number.isInteger(e.kind) && e.kind >= 0 && e.kind <= 65535
    && typeof e.content === 'string' && Array.isArray(e.tags) && e.tags.length <= 5000
    && e.tags.every((t: unknown) => Array.isArray(t) && t.length > 0 && t.every((v) => typeof v === 'string'));
}

const MAX_LIST = 2000;
/** Returns a clean filter, or a reason it can't be used. */
export function readFilter(raw: any): Filter | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'filter must be an object';
  const out: Filter = {};
  for (const [key, v] of Object.entries(raw)) {
    if (key === 'since' || key === 'until' || key === 'limit') {
      if (!Number.isInteger(v) || (v as number) < 0) return `${key} must be a whole number`;
      out[key] = v as number;
    } else if (key === 'search') {
      if (typeof v !== 'string' || v.length > 200) return 'search must be short text';
      out.search = v;
    } else if (key === 'ids' || key === 'authors' || key === 'kinds' || /^#[a-zA-Z]$/.test(key)) {
      if (!Array.isArray(v) || v.length > MAX_LIST) return `${key} must be a list of at most ${MAX_LIST}`;
      const ok = key === 'kinds' ? v.every(Number.isInteger)
        : ['ids', 'authors', '#e', '#p'].includes(key) ? v.every(isHex64) : v.every((x) => typeof x === 'string');
      if (!ok) return `${key} has a value that isn't allowed`;
      (out as any)[key] = v;
    } else return `unknown filter part ${key.slice(0, 20)}`;
  }
  return out;
}

export function matches(f: Filter, e: NostrEvent): boolean {
  if (f.ids && !f.ids.includes(e.id)) return false;
  if (f.authors && !f.authors.includes(e.pubkey)) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.since !== undefined && e.created_at < f.since) return false;
  if (f.until !== undefined && e.created_at > f.until) return false;
  if (f.search) {
    const text = e.content.toLowerCase();
    if (!f.search.toLowerCase().split(/\s+/).every((w) => text.includes(w))) return false;
  }
  for (const key of Object.keys(f)) {
    if (key[0] !== '#') continue;
    const wanted = f[key as `#${string}`]!;
    if (!e.tags.some((t) => t[0] === key[1] && wanted.includes(t[1]))) return false;
  }
  return true;
}
