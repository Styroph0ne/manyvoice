// Finds scams and floods by how they behave, not by what opinion they hold. The app uses all of it, on the reader's own device. A server only looks for floods, unless its owner asks for more.

/** Web addresses, including ones written without https:// in front. */
const ENDINGS = 'com|net|org|io|cc|xyz|top|app|dev|site|online|shop|vip|club|sh';
const LINK = new RegExp(`(?:https?:\\/\\/|www\\.)\\S+|\\b(?:[a-z0-9-]{1,63}\\.){1,5}(?:(?:${ENDINGS}|[a-z]{2})\\/\\S+|(?:${ENDINGS})(?![\\p{L}\\p{N}.-]))`, 'giu');
const CONTACT = /\b(telegram|whats\s?app|t\.me|wa\.me|signal me|dm me|text me|inbox me|message me (on|at|via))\b/iu;
const MONEY = /(^|[^\p{L}])(eth|ethereum|btc|bitcoin|crypto\p{L}*|usdt|usdc|sol|solana|doge|xrp|bnb|nfts?|tokens?|coins?|cash|cripto\p{L}*|криптовалют\p{L}*)(?!\p{L})|[$€£]\s?\d/iu;
/** Promises of something for nothing. */
const BAIT = /(^|[^\p{L}])(air\s?drops?|give\s?aways?|sorteo gratis|(free|win|claim|collect|double|triple|unlock)\s+(up to\s+|your\s+|a\s+|some\s+|the\s+|\p{L}*\s?\d[\d.,]*\s*)*(eth|ethereum|btc|bitcoin|crypto|usdt|usdc|sol|tokens?|coins?|nfts?|prizes?|rewards?|bonus(es)?|money|cash)|prize pool|guaranteed (profits?|returns?|income)|risk[- ]free (profits?|returns?)|\d+x (your|returns?|profits?)|(gana|reclama) (tu|tus|hasta)\s)(?!\p{L})/iu;
/** The other classic: someone who can "recover" stolen money. */
const RECOVERY = /(recover(y|ed|ing)?|retriev\p{L}*|got back)\b.{0,60}\b(lost|stolen|scammed|my|your)\b.{0,40}\b(funds?|crypto|bitcoin|btc|wallets?|money|coins?)/iu;
const WALLET = /(^|[^\p{L}])(wallets?|seed phrases?|presales?|casinos?|slots?|jackpots?|forex|trading signals?|passive income|investment platform)(?!\p{L})/iu;

const plain = (text: string) => text.slice(0, 4000).normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
const ONE_LINK = new RegExp(LINK.source, 'iu'); // LINK remembers where it stopped, which is wrong for a simple yes or no
export const hasLink = (text: string) => ONE_LINK.test(plain(text));

/** From 0 to 1, how much the words read like a scam. A link or a private contact is always needed, so talking about money or scams is fine. */
export function scamWords(text: string): number {
  const t = plain(text), away = hasLink(t) || CONTACT.test(t);
  if (!away) return 0;
  const words = t.replace(LINK, ' ');
  // People warning each other about scams use the same words, so they get the benefit of the doubt.
  if (/(^|[^\p{L}])(scam\p{L}*|phishing|beware|fraud\p{L}*|estafa|golpe)(?!\p{L})/iu.test(words)) return 0.5;
  if (RECOVERY.test(words) && CONTACT.test(t)) return 1;
  if (BAIT.test(words) && (MONEY.test(words) || WALLET.test(words))) return words.length < 700 ? 1 : 0.5;
  return (BAIT.test(words) || WALLET.test(words)) && words.length < 400 ? 0.5 : 0;
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; };
const SAMPLE = 12, RUN = 3, FEWEST = 6;
/** A few numbers that stand for the wording. Links, names and numbers are ignored, because floods change those each time. */
export function fingerprints(text: string): number[] {
  const words = plain(text).toLowerCase().replace(LINK, ' ').replace(/nostr:\S+|[@#]\S+|\S*\d\S*/g, ' ').match(/\p{L}+/gu) ?? [];
  if (words.length < FEWEST) return [];
  const all = new Set<number>();
  for (let i = 0; i + RUN <= words.length && i < 400; i++) all.add(hash(words.slice(i, i + RUN).join(' ')));
  return [...all].sort((a, b) => a - b).slice(0, SAMPLE); // the smallest ones, so similar posts pick the same ones
}

/** Parts of a link that say who shared it, not where it goes. */
const SHARER = /^(utm_.*|ref|referr?al|referrer|r|invite|inviter|aff|affiliate|code|promo|si|s|t|fbclid|gclid|igshid|share|source|from)$/i;
const MEDIA = /\.(jpe?g|png|gif|webp|avif|mp4|webm|mov|m4v|mp3)$/i;
/** The page a post sends people to, without the part that changes each time. Photos and video don't count. */
export function destination(text: string): string {
  for (const [url] of plain(text).matchAll(LINK)) {
    const [address, query = ''] = url.replace(/#.*$/, '').split('?');
    const page = address.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\s/.,;:!)\]]+$/, '');
    if (!page || MEDIA.test(page)) continue;
    const rest = query.split('&').filter((q) => q && !SHARER.test(q.split('=')[0])).sort().join('&'); // on YouTube, for example, this is what tells videos apart
    return rest ? `${page}?${rest}` : page;
  }
  return '';
}

const FEW = 3, MANY = 8;
/** Remembers which accounts used which wording and links, so the same message from many accounts stands out. */
export class Crowd {
  private users = new Map<number, Set<string>>();
  private prints = new Map<string, number[]>();
  private pages = new Map<string, Set<string>>();
  private pageOf = new Map<string, string>();
  private habits = new Map<string, Map<number, number>>();
  private pushed = new Map<string, number>();
  private most: number;
  constructor(most = 8000) { this.most = most; }
  add(id: string, author: string, text: string) {
    if (this.prints.has(id)) return;
    const prints = fingerprints(text);
    this.prints.set(id, prints);
    const own = this.habits.get(author) ?? new Map<number, number>();
    for (const p of prints) { const s = this.users.get(p); if (!s) this.users.set(p, new Set([author])); else if (s.size < 40) s.add(author); own.set(p, (own.get(p) ?? 0) + 1); }
    if (own.size && own.size < 400) this.habits.set(author, own);
    const page = destination(text);
    if (page) { this.pageOf.set(id, page); this.pushed.set(`${author} ${page}`, (this.pushed.get(`${author} ${page}`) ?? 0) + 1); this.pages.set(page, (this.pages.get(page) ?? new Set()).add(author)); }
    if (this.prints.size > this.most) this.forget();
  }
  /** How many other accounts posted mostly the same words. */
  copies(id: string, author: string): number {
    const prints = this.prints.get(id);
    if (!prints?.length) return 0;
    const counts = prints.map((p) => { const s = this.users.get(p); return s ? s.size - (s.has(author) ? 1 : 0) : 0; }).sort((a, b) => b - a);
    return counts[Math.floor((counts.length - 1) / 2)]; // at least half of the wording is shared by this many
  }
  /** How many other accounts sent people to the same page. */
  sharing(id: string, author: string): number { const s = this.pages.get(this.pageOf.get(id) ?? ''); return s ? s.size - (s.has(author) ? 1 : 0) : 0; }
  /** How many times this account has sent people to the same page. */
  pushes(id: string, author: string): number { return this.pushed.get(`${author} ${this.pageOf.get(id)}`) ?? 0; }
  /** True if at least a quarter of the wording is used by many other accounts, as when a flood fills in a template. */
  isTemplate(id: string, author: string): boolean {
    const counts = (this.prints.get(id) ?? []).map((p) => { const s = this.users.get(p); return s ? s.size - (s.has(author) ? 1 : 0) : 0; }).sort((a, b) => b - a);
    return counts.length > 0 && counts[Math.floor((counts.length - 1) / 4)] >= MANY;
  }
  /** Whether a feed has already shown this message, going by a widely shared page or a quarter of the wording. Remembers it in `shown`. */
  alreadyShown(id: string, author: string, shown: Set<number | string>): boolean {
    const prints = this.prints.get(id) ?? [], page = this.sharing(id, author) >= MANY ? this.pageOf.get(id)! : '';
    const same = (!!page && shown.has(page)) || (prints.length > 0 && prints.filter((p) => shown.has(p)).length / prints.length >= 0.25);
    for (const p of prints) shown.add(p);
    if (page) shown.add(page);
    return same;
  }
  /** How many times this account has posted mostly the same words. */
  repeats(id: string, author: string): number {
    const own = this.habits.get(author), counts = (this.prints.get(id) ?? []).map((p) => own?.get(p) ?? 0).sort((a, b) => b - a);
    return counts.length ? counts[Math.floor((counts.length - 1) / 2)] : 0;
  }
  private forget() {
    const old = [...this.prints.keys()].slice(0, Math.floor(this.most / 4));
    for (const id of old) { for (const p of this.prints.get(id)!) this.users.delete(p); this.prints.delete(id); this.pageOf.delete(id); }
    this.habits.clear(); this.pages.clear(); this.pushed.clear();
  }
  clear() { for (const m of [this.users, this.prints, this.pages, this.pageOf, this.habits, this.pushed]) m.clear(); }
}

/** True for accounts that post like a machine: fast for hours on end, or like clockwork. */
export function postsLikeABot(times: number[]): boolean {
  const t = [...times].sort((a, b) => a - b).slice(-60);
  if (t.length < 8) return false;
  const hours = (t.at(-1)! - t[0]) / 3600;
  if (hours >= 1.5 && t.length / hours >= 6) return true;
  const gaps = t.slice(1).map((x, i) => x - t[i]), usual = gaps.reduce((n, g) => n + g, 0) / gaps.length;
  return usual >= 60 && Math.sqrt(gaps.reduce((n, g) => n + (g - usual) ** 2, 0) / gaps.length) / usual < 0.12;
}

/** What the words alone say. This never changes, so it's worked out once per post. */
export type Reading = { scam: number; link: boolean; long: boolean; tagged: boolean };
export function readText(text: string): Reading {
  const words = plain(text).replace(LINK, ' '), HASHTAG = /#[\p{L}\p{N}_]+/gu;
  // Nothing but hashtags and a page to visit. Artists and photographers use plenty of hashtags too, but they also say something.
  const said = words.replace(HASHTAG, ' ').match(/\p{L}/gu)?.length ?? 0;
  return { scam: scamWords(text), link: hasLink(text), long: (words.match(/\p{L}+/gu)?.length ?? 0) >= 12, tagged: (words.match(HASHTAG)?.length ?? 0) >= 4 && said < 12 && destination(text) !== '' };
}

export type Clues = Reading & { copies: number; sharing: number; answer: boolean; named: boolean; mentions: number; bot: boolean };
export type Reason = 'scam' | 'tags' | 'copies' | 'link' | 'crowd' | 'stranger' | 'bot';
/** Adds up the clues about a post by someone the reader has no connection to. 1 or more means it's probably spam. */
export function judge(c: Clues): { score: number; why: Reason[] } {
  const parts: [Reason, number][] = [];
  if (c.scam) parts.push(['scam', c.scam]);
  if (c.tagged) parts.push(['tags', 1]);
  // Wishing someone a happy birthday in the same words is normal. The same long message or link, sent to strangers by many accounts, isn't.
  if (c.answer ? (c.link && c.copies >= FEW) || (c.long && c.copies >= FEW + 2) : c.link && (c.copies >= MANY || (c.copies >= 2 && c.sharing >= MANY))) parts.push(['copies', 1]);
  if (c.answer && c.sharing >= FEW) parts.push(['link', 0.5]); // many people can share one good link, so this is never enough alone
  if (c.mentions > 12) parts.push(['crowd', 0.6]);
  if (c.answer && c.link && !c.named) parts.push(['stranger', 0.5]);
  if (c.answer && c.bot) parts.push(['bot', 0.5]);
  return { score: parts.reduce((n, p) => n + p[1], 0), why: parts.map((p) => p[0]) };
}
