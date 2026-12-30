import { getEventHash, verifyEvent } from 'nostr-tools/pure';
import { isWellFormed, type Filter, type NostrEvent } from '../../shared/protocol.ts';

export type Unsigned = { kind: number; content: string; tags: string[][]; created_at: number };
export type SignFn = (e: Unsigned) => Promise<NostrEvent>;
export type Delivery = { url: string; ok: boolean; why: string };
type Sub = { filters: Filter[]; signIn: boolean; only?: string[]; onEvent: (e: NostrEvent, url: string) => void; onDone?: (url: string) => void };

const CONNECT_LIMIT = 8000;
/** On a slow connection, giving up after the same short wait every time would mean never getting through. */
const LONGEST_CONNECT = 30000;
const REPLY_LIMIT = 8000;
const CHECK_EVERY = 25000;
const NOBODY = '0'.repeat(64);
const now = () => Math.floor(Date.now() / 1000);

/** Some servers put "ERROR:" in front of the reason they give. */
const reason = (text: unknown) => String(text ?? '').replace(/^error:\s*/i, '');

/** One connection to one server. Keeps retrying, because a blocked server may come back. */
class Link {
  url: string;
  state: 'connecting' | 'on' | 'off' = 'connecting';
  /** How long the server takes to answer, in milliseconds. */
  ms: number | null = null;
  private net: Net;
  private socket: WebSocket | null = null;
  private pause = 1000;
  private retry?: ReturnType<typeof setTimeout>;
  private patience = CONNECT_LIMIT;
  private checker?: ReturnType<typeof setInterval>;
  private silence?: ReturnType<typeof setTimeout>;
  private asked = 0;
  private challenge = '';
  private signingIn: Promise<boolean> | null = null;
  private replies = new Map<string, (ok: boolean, why: string) => void>();
  private refused = new Set<string>();
  private closed = false;
  /** Posts are checked in the background, so everything after them waits its turn. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(url: string, net: Net) { this.url = url; this.net = net; this.open(); }

  private set(state: Link['state']) { if (this.state !== state) { this.state = state; this.net.changed(); } }

  open() {
    clearTimeout(this.retry);
    if (this.closed || this.socket) return;
    this.set('connecting');
    let socket: WebSocket;
    try { socket = new WebSocket(this.url); } catch { return this.lost(); }
    this.socket = socket;
    const limit = setTimeout(() => { this.patience = Math.min(this.patience * 2, LONGEST_CONNECT); this.drop(socket); }, this.patience);
    socket.onopen = () => {
      clearTimeout(limit);
      this.pause = 1000;
      this.set('on');
      for (const [id, sub] of this.net.subs) this.request(id, sub);
      this.check();
      this.checker = setInterval(() => this.check(), CHECK_EVERY);
      this.net.settle(this.url);
    };
    socket.onmessage = (m) => { if (this.socket === socket) this.receive(String(m.data)); };
    socket.onclose = () => { clearTimeout(limit); this.drop(socket); };
  }

  /** Doesn't wait for a polite goodbye: a blocked connection never sends one. */
  private drop(socket: WebSocket) {
    if (this.socket !== socket) return;
    this.socket = null;
    socket.onmessage = socket.onclose = socket.onopen = null;
    try { socket.close(); } catch { /* already gone */ }
    this.lost();
  }

  private lost() {
    clearInterval(this.checker);
    clearTimeout(this.silence);
    this.ms = null;
    this.challenge = '';
    this.signingIn = null;
    this.refused.clear();
    for (const reply of [...this.replies.values()]) reply(false, 'The connection was lost');
    this.set('off');
    for (const sub of this.net.subs.values()) if (this.covers(sub)) sub.onDone?.(this.url);
    if (this.closed) return;
    this.retry = setTimeout(() => this.open(), this.pause * (0.7 + Math.random() * 0.6));
    this.pause = Math.min(this.pause * 2, 60000);
  }

  /** Asks a trivial question. No answer means the server is blocked or gone, even if the connection looks open. */
  private check() {
    this.asked = performance.now();
    this.send('REQ', 'check', { ids: [NOBODY], limit: 1 });
    clearTimeout(this.silence);
    const socket = this.socket;
    this.silence = setTimeout(() => { if (socket) this.drop(socket); }, 10000);
  }

  private send(...message: unknown[]) { if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message)); }
  covers(sub: Sub) { return !sub.only || sub.only.includes(this.url); }
  request(id: string, sub: Sub) { if (this.state === 'on' && this.covers(sub)) this.send('REQ', id, ...sub.filters); }
  cancel(id: string) { this.refused.delete(id); this.send('CLOSE', id); }

  private receive(text: string) {
    let m: any;
    try { m = JSON.parse(text); } catch { return; }
    if (!Array.isArray(m)) return;
    const [type, id] = m;
    if (type === 'EVENT') { if (!this.net.subs.has(id)) return; const good = this.net.check(m[2], this.url); this.line = this.line.then(async () => { if (await good) this.net.subs.get(id)?.onEvent(m[2], this.url); }); }
    else if (type === 'EOSE' && id === 'check') {
      clearTimeout(this.silence);
      this.ms = Math.round(performance.now() - this.asked);
      this.send('CLOSE', 'check');
      this.net.changed();
    } else if (type === 'EOSE') this.line = this.line.then(() => this.net.subs.get(id)?.onDone?.(this.url));
    else if (type === 'OK') this.replies.get(id)?.(m[2] === true, reason(m[3]));
    else if (type === 'AUTH' && typeof id === 'string') this.challenge = id;
    else if (type === 'CLOSED') {
      const sub = this.net.subs.get(id);
      if (!sub) return;
      if (reason(m[2]).startsWith('auth-required') && sub.signIn && !this.refused.has(id)) {
        this.refused.add(id);
        this.signIn().then((ok) => (ok && this.net.subs.has(id) ? this.request(id, sub) : sub.onDone?.(this.url)));
      } else sub.onDone?.(this.url);
    }
  }

  private signIn(): Promise<boolean> {
    return (this.signingIn ??= (async () => {
      if (!this.challenge || !this.net.sign) return false;
      const e = await this.net.sign({ kind: 22242, content: '', created_at: now(), tags: [['relay', this.url], ['challenge', this.challenge]] }).catch(() => null);
      return !!e && (await this.deliver('AUTH', e)).ok;
    })());
  }

  forgetPerson() { this.signingIn = null; }

  private deliver(type: 'EVENT' | 'AUTH', e: NostrEvent): Promise<Delivery> {
    return new Promise((done) => {
      const finish = (ok: boolean, why: string) => { clearTimeout(limit); this.replies.delete(e.id); done({ url: this.url, ok, why }); };
      const limit = setTimeout(() => finish(false, 'No answer'), REPLY_LIMIT);
      this.replies.set(e.id, finish);
      this.send(type, e);
    });
  }

  async publish(e: NostrEvent): Promise<Delivery> {
    if (this.state !== 'on') return { url: this.url, ok: false, why: 'Not connected' };
    return this.deliver('EVENT', e);
  }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    if (this.socket) this.drop(this.socket);
  }
}

/** All the servers a person uses, treated as one. Any of them can vanish without losing anything. */
export class Net {
  links = new Map<string, Link>();
  subs = new Map<string, Sub>();
  sign: SignFn | null = null;
  /** Which servers each post has been seen on. */
  seenOn = new Map<string, Set<string>>();
  /** Posts a server missed while it was unreachable, sent when it returns. */
  owed = new Map<string, NostrEvent[]>();
  onChange: () => void = () => {};
  onOwed: () => void = () => {};
  private count = 0;

  changed() { this.onChange(); }

  use(urls: string[]) {
    for (const [url, link] of this.links) if (!urls.includes(url)) { link.close(); this.links.delete(url); this.owed.delete(url); }
    for (const url of urls) if (!this.links.has(url)) this.links.set(url, new Link(url, this));
    this.changed();
  }

  /** Try every unreachable server again now, for example after the device wakes up. */
  hurry() { for (const l of this.links.values()) if (l.state === 'off') l.open(); }
  forgetPerson() { this.sign = null; for (const l of this.links.values()) l.forgetPerson(); }
  get on() { return [...this.links.values()].filter((l) => l.state === 'on'); }

  /** Checks signatures away from the screen, if the browser allows it. */
  checker: ((e: NostrEvent) => Promise<boolean>) | null = null;
  private checking = new Map<string, Promise<boolean>>();
  /** Like `accept`, but without holding up the screen. A post arriving from several servers has its signature checked once. */
  check(e: NostrEvent, url: string): boolean | Promise<boolean> {
    if (!this.checker || !isWellFormed(e) || this.seenOn.has(e.id)) return this.accept(e, url);
    const before = this.checking.get(e.id);
    if (before) return before.then(() => this.accept(e, url)); // now known, so this only compares fingerprints
    const job = this.checker(e).then((good) => good && e.created_at <= Date.now() / 1000 + 3600 && this.know(e, url), () => this.accept(e, url)).finally(() => this.checking.delete(e.id));
    this.checking.set(e.id, job);
    return job;
  }
  private know(e: NostrEvent, url: string) { const s = this.seenOn.get(e.id); if (s) s.add(url); else this.seenOn.set(e.id, new Set([url])); return true; }
  /** For posts saved on this device, whose signatures were checked before they were saved. */
  recall(e: NostrEvent) { try { return isWellFormed(e) && getEventHash(e) === e.id && this.know(e, 'this device'); } catch { return false; } }

  /** Every post is checked against its author's signature, so no server can change or invent one. */
  accept(e: NostrEvent, url: string): boolean {
    // Malformed posts could break the screen, and posts from the future would stay pinned to the top.
    if (!isWellFormed(e) || e.created_at > Date.now() / 1000 + 3600) return false;
    const known = this.seenOn.get(e.id);
    try {
      // An ID is the fingerprint of the content, so for a post already checked a matching fingerprint is enough.
      if (known ? getEventHash(e) !== e.id : !verifyEvent(e)) return false;
    } catch { return false; }
    if (known) { if (!known.has(url)) { known.add(url); this.changed(); } return true; }
    this.seenOn.set(e.id, new Set([url]));
    return true;
  }

  subscribe(filters: Filter[], onEvent: Sub['onEvent'], options: { signIn?: boolean; only?: string[]; onDone?: Sub['onDone'] } = {}) {
    const id = `s${this.count++}`;
    const sub: Sub = { filters, onEvent, signIn: options.signIn ?? false, only: options.only, onDone: options.onDone };
    this.subs.set(id, sub);
    for (const l of this.links.values()) l.request(id, sub);
    return () => { if (this.subs.delete(id)) for (const l of this.links.values()) if (l.covers(sub)) l.cancel(id); };
  }

  /** Asks all reachable servers and waits for them, but never longer than the limit. */
  query(filters: Filter[], onEvent: Sub['onEvent'], { limit = 5000, signIn = false, only = undefined as string[] | undefined } = {}): Promise<{ answered: number }> {
    return new Promise((done) => {
      const waiting = new Set([...this.links.values()].filter((l) => l.state !== 'off' && (!only || only.includes(l.url))).map((l) => l.url));
      let answered = 0;
      const finish = () => { clearTimeout(timer); stop(); done({ answered }); };
      const timer = setTimeout(finish, limit);
      const stop = this.subscribe(filters, onEvent, { signIn, only, onDone: (url) => {
        if (!waiting.delete(url)) return;
        if (this.links.get(url)?.state === 'on') answered++;
        if (!waiting.size) finish();
      } });
      if (!waiting.size) queueMicrotask(finish);
    });
  }

  async publish(e: NostrEvent): Promise<Delivery[]> {
    const results = await Promise.all([...this.links.values()].map((l) => l.publish(e)));
    for (const r of results) {
      if (r.ok) this.accept(e, r.url);
      else if (r.why === 'Not connected' || r.why === 'No answer' || r.why === 'The connection was lost' || r.why.startsWith('rate-limited')) this.owe(r.url, e);
    }
    return results;
  }

  private owe(url: string, e: NostrEvent) {
    if (!this.links.has(url)) return; // the person stopped using that server
    const list = this.owed.get(url) ?? [];
    if (!list.some((x) => x.id === e.id)) this.owed.set(url, [...list, e].slice(-500));
    this.onOwed();
  }

  /** Catches a server up on what it missed. */
  async settle(url: string) {
    const list = this.owed.get(url);
    if (!list?.length) return;
    this.owed.delete(url);
    for (const e of list) {
      const r = await this.links.get(url)?.publish(e);
      if (r?.ok) this.accept(e, url);
      else if (!r || !/^(blocked|invalid|restricted)/.test(r.why)) this.owe(url, e);
    }
    this.onOwed();
    this.changed();
  }

  /** Sends to servers this person doesn't normally use, then hangs up. Never signs in, so it doesn't say who is asking. */
  async publishTo(urls: string[], e: NostrEvent): Promise<Delivery[]> {
    return Promise.all(urls.map(async (url) => {
      const mine = this.links.get(url);
      if (mine) return mine.publish(e);
      return new Promise<Delivery>((done) => {
        const visitor = new Net();
        const finish = (d: Delivery) => { clearTimeout(timer); visitor.use([]); done(d); };
        const timer = setTimeout(() => finish({ url, ok: false, why: 'Not reachable' }), CONNECT_LIMIT);
        visitor.onChange = () => { if (visitor.links.get(url)?.state === 'on') { visitor.onChange = () => {}; visitor.links.get(url)!.publish(e).then(finish); } };
        visitor.use([url]);
      });
    }));
  }
}
