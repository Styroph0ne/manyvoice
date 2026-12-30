import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { verifyEvent } from 'nostr-tools/pure';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Config } from './config.ts';
import { RateLimit } from './limits.ts';
import { PRIVATE_MESSAGE, SIGN_IN, isTemporary, isWellFormed, matches, now, readFilter, tagValue, type Filter, type NostrEvent } from '../../shared/protocol.ts';
import { isUnsafe } from '../../shared/safety.ts';
import { Crowd, hasLink, scamWords } from '../../shared/spam.ts';
import type { Store } from './store.ts';

type Client = { ws: WebSocket; address: string; host: string; challenge: string; asked: boolean; people: Set<string>; subs: Map<string, Filter[]>; alive: boolean };

const MAX_SUBSCRIPTIONS = 60;
const MAX_FILTERS = 12;
const MAX_CLOCK_SKEW = 15 * 60;
/** How many other accounts must post the same message with a link before it counts as a flood. */
const FLOOD = 10;
const WORDS = [1, 42, 1111];
const MAX_WAITING_BYTES = 8 * 1024 * 1024;

/** Speaks the Nostr protocol: takes in signed posts, checks them, and hands them to whoever asked. */
export class Relay {
  private config: Config;
  private store: Store;
  private clients = new Set<Client>();
  private sockets: WebSocketServer;
  private posts: RateLimit;
  private requests: RateLimit;
  private people: RateLimit;
  private crowd = new Crowd();
  private timer: NodeJS.Timeout;

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    this.sockets = new WebSocketServer({ noServer: true, maxPayload: config.maxPostBytes * 2 });
    this.posts = new RateLimit(config.postsPerMinute);
    this.requests = new RateLimit(config.requestsPerMinute);
    this.people = new RateLimit(config.postsPerMinutePerPerson);
    this.timer = setInterval(() => this.tidy(), 30000);
    this.timer.unref();
  }

  get online() { return this.clients.size; }

  accept(req: IncomingMessage, socket: any, head: Buffer, address: string) {
    this.sockets.handleUpgrade(req, socket, head, (ws) => {
      const client: Client = { ws, address, host: req.headers.host ?? '', challenge: randomBytes(16).toString('hex'), asked: false, people: new Set(), subs: new Map(), alive: true };
      this.clients.add(client);
      ws.on('pong', () => { client.alive = true; });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => this.clients.delete(client));
      ws.on('message', (data) => {
        try { this.receive(client, String(data)); }
        catch (error) { console.error('Could not handle a message:', error); this.send(client, ['NOTICE', 'error: something went wrong here']); }
      });
    });
  }

  close() {
    clearInterval(this.timer);
    for (const c of this.clients) c.ws.terminate();
    this.sockets.close();
  }

  private tidy() {
    this.posts.forgetIdle();
    this.requests.forgetIdle();
    this.people.forgetIdle();
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }

  private send(c: Client, message: unknown[]) {
    if (c.ws.readyState !== c.ws.OPEN) return;
    if (c.ws.bufferedAmount > MAX_WAITING_BYTES) return c.ws.terminate();
    c.ws.send(JSON.stringify(message));
  }

  private receive(c: Client, text: string) {
    let message: any;
    try { message = JSON.parse(text); } catch { return this.send(c, ['NOTICE', 'invalid: that was not JSON']); }
    if (!Array.isArray(message)) return this.send(c, ['NOTICE', 'invalid: messages are lists']);
    const [type, ...rest] = message;
    if (type === 'EVENT') this.receivePost(c, rest[0]);
    else if (type === 'REQ') this.subscribe(c, rest[0], rest.slice(1));
    else if (type === 'CLOSE') c.subs.delete(rest[0]);
    else if (type === 'AUTH') this.signIn(c, rest[0]);
    else this.send(c, ['NOTICE', 'unsupported: unknown message']);
  }

  private receivePost(c: Client, e: any) {
    const id = typeof e?.id === 'string' ? e.id.slice(0, 64) : '';
    const no = (why: string) => this.send(c, ['OK', id, false, why]);
    if (!isWellFormed(e)) return no('invalid: the post is not formed correctly');
    if (!this.posts.allow(c.address)) return no('rate-limited: too many posts, wait a moment');
    const why = this.refusal(e);
    if (why) return no(why);
    if (!verifyEvent(e)) return no('invalid: the signature does not match');
    // Only after checking the signature, or a stranger could use up someone else's turn or make their words look like a flood.
    if (e.kind !== PRIVATE_MESSAGE && !this.people.allow(e.pubkey)) return no('rate-limited: this account is posting too fast, wait a moment');
    if (this.isFlood(e)) return no('blocked: many accounts are posting this same message here');
    if (!isTemporary(e.kind)) {
      const result = this.store.save(e);
      if (result === 'duplicate') return this.send(c, ['OK', id, true, 'duplicate: already have it']);
      if (result === 'deleted') return no('blocked: its author deleted it');
      if (result === 'outdated') return this.send(c, ['OK', id, true, 'duplicate: have a newer version']);
    }
    this.send(c, ['OK', id, true, '']);
    this.share(e);
  }

  /** The owner's rules for this server only. Other servers can decide differently. */
  private refusal(e: NostrEvent): string | null {
    const { onlyPeople, blockedWords, maxPostBytes, spam } = this.config;
    if (e.kind === SIGN_IN) return 'invalid: sign-in messages are not posts';
    if (JSON.stringify(e).length > maxPostBytes) return 'invalid: the post is too long';
    if (e.created_at > now() + MAX_CLOCK_SKEW) return 'invalid: the post is dated in the future';
    const expires = Number(tagValue(e, 'expiration'));
    if (expires && expires <= now()) return 'invalid: the post has already expired';
    if (this.store.isBlocked('post', e.id)) return 'blocked: this server removed that post';
    if (e.kind === PRIVATE_MESSAGE) return e.tags.some((t) => t[0] === 'p') ? null : 'invalid: a private message needs a recipient';
    if (this.store.isBlocked('person', e.pubkey)) return 'blocked: you can not post on this server';
    if (onlyPeople.length && !onlyPeople.includes(e.pubkey)) return 'restricted: this server is for invited people';
    if (isUnsafe(e)) return 'blocked: this looks like it puts children at risk';
    if (spam === 'all' && WORDS.includes(e.kind) && scamWords(e.content) >= 1) return 'blocked: this reads like a scam, which this server does not accept';
    const text = e.content.toLowerCase();
    if (blockedWords.some((w) => w && text.includes(w.toLowerCase()))) return 'blocked: this server does not accept that content';
    return null;
  }

  private isFlood(e: NostrEvent): boolean {
    if (this.config.spam === 'off' || !WORDS.includes(e.kind) || !hasLink(e.content)) return false;
    this.crowd.add(e.id, e.pubkey, e.content);
    return this.crowd.copies(e.id, e.pubkey) >= FLOOD;
  }

  share(e: NostrEvent) {
    const readers = e.kind === PRIVATE_MESSAGE ? e.tags.filter((t) => t[0] === 'p').map((t) => t[1]) : null;
    for (const c of this.clients) {
      if (readers && !readers.some((p) => c.people.has(p))) continue;
      for (const [sub, filters] of c.subs) if (filters.some((f) => matches(f, e))) this.send(c, ['EVENT', sub, e]);
    }
  }

  private subscribe(c: Client, sub: unknown, raw: unknown[]) {
    if (typeof sub !== 'string' || !sub || sub.length > 64) return this.send(c, ['NOTICE', 'invalid: bad subscription name']);
    const no = (why: string) => { c.subs.delete(sub); this.send(c, ['CLOSED', sub, why]); };
    if (!this.requests.allow(c.address)) return no('rate-limited: too many requests, wait a moment');
    if (!raw.length || raw.length > MAX_FILTERS) return no(`invalid: use 1 to ${MAX_FILTERS} filters`);
    if (!c.subs.has(sub) && c.subs.size >= MAX_SUBSCRIPTIONS) return no('error: too many open subscriptions');
    const filters: Filter[] = [];
    for (const r of raw) {
      const f = readFilter(r);
      if (typeof f === 'string') return no(`invalid: ${f}`);
      filters.push(f);
    }
    if (filters.some((f) => f.kinds?.includes(PRIVATE_MESSAGE)) && !c.people.size) {
      if (!c.asked) { c.asked = true; this.send(c, ['AUTH', c.challenge]); }
      return no('auth-required: sign in to read your private messages');
    }
    c.subs.set(sub, filters);
    const seen = new Set<string>();
    for (const f of filters) {
      if (f.limit === 0) continue;
      for (const e of this.store.find(f, c.people)) if (!seen.has(e.id)) { seen.add(e.id); this.send(c, ['EVENT', sub, e]); }
    }
    this.send(c, ['EOSE', sub]);
  }

  private signIn(c: Client, e: any) {
    const id = typeof e?.id === 'string' ? e.id.slice(0, 64) : '';
    const no = (why: string) => this.send(c, ['OK', id, false, why]);
    if (!isWellFormed(e) || e.kind !== SIGN_IN) return no('invalid: not a sign-in message');
    if (Math.abs(now() - e.created_at) > 600) return no('invalid: the sign-in message is too old');
    if (tagValue(e, 'challenge') !== c.challenge) return no('invalid: wrong challenge');
    if (!this.isThisServer(tagValue(e, 'relay'), c.host)) return no('invalid: that sign-in is for another server');
    if (!verifyEvent(e)) return no('invalid: the signature does not match');
    c.people.add(e.pubkey);
    this.send(c, ['OK', id, true, '']);
  }

  private isThisServer(address: string | undefined, host: string) {
    try {
      const claimed = new URL(address ?? '').host;
      return claimed === (this.config.publicUrl ? new URL(this.config.publicUrl).host : host);
    } catch { return false; }
  }
}
