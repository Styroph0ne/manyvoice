import type { NostrEvent } from './protocol.ts';

// Almost everything here is left to each person and each server owner. Protecting children isn't.
// These rules are simple and only know English, so they catch the obvious cases and don't replace people looking at reports.

const YOUNG = /(^|[^\p{L}\p{N}])(pre-?teens?|teens?|teenagers?|minors?|under-?\s?age|under\s?-?1[0-8]|kids?|child(ren)?|school-?\s?(boys?|girls?)|(9|1[0-7])\s?(yo|y\/o|yrs?|years?[\s-]old))(?![\p{L}\p{N}])/iu;
const SEXUAL = /(^|[^\p{L}])(nsfw|porn\p{L}*|nudes?|naked|sex|sexy|sexual|sexting|kinks?|kinky|fetish\p{L}*|horny|hentai|onlyfans|xxx|(send|trade|swap)(\s(me|us|your|ur|some|any))*\s(pics?|pictures?|photos?|selfies?|vids?|videos?))(?!\p{L})/iu;
export const ADULT_TAG = /^(nsfw|porn|nude|nudity|hentai|xxx|onlyfans)|^(sex|adult|18\+)$/i;

/** True if words about children and sexual words, or requests for pictures, appear together. News and support groups can match too. */
export function endangersChildren(text: string): boolean { const t = text.normalize('NFKC'); return YOUNG.test(t) && SEXUAL.test(t); }

const known = new WeakMap<NostrEvent, boolean>();
/** True for channels that seek sexual or private pictures from young people, and for posts tagged as adult that mention children. Never shown or stored. */
export function isUnsafe(e: NostrEvent): boolean {
  let is = known.get(e);
  if (is === undefined) {
    const tags = e.tags.filter((t) => t[0] === 't' || t[0] === 'title').map((t) => t[1] ?? '');
    is = e.kind === 40 || e.kind === 41 ? endangersChildren(e.content) : tags.some((t) => ADULT_TAG.test(t)) && YOUNG.test(`${e.content} ${tags.join(' ')}`.normalize('NFKC'));
    known.set(e, is);
  }
  return is;
}
