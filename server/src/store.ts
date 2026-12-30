import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { DELETION, PRIVATE_MESSAGE, isAddressable, isReplaceable, now, tagValue, type Filter, type NostrEvent } from '../../shared/protocol.ts';

export type SaveResult = 'saved' | 'duplicate' | 'outdated' | 'deleted';
export type FileRow = { hash: string; type: string; size: number; uploaded: number };

/** Keeps posts and the list of files in one SQLite database. */
export class Store {
  db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'manyvoice.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, created_at INTEGER NOT NULL, kind INTEGER NOT NULL,
        tags TEXT NOT NULL, content TEXT NOT NULL, sig TEXT NOT NULL, d TEXT, expires INTEGER) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS events_time ON events (created_at DESC);
      CREATE INDEX IF NOT EXISTS events_kind ON events (kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS events_author ON events (pubkey, kind, created_at DESC);
      CREATE TABLE IF NOT EXISTS tags (name TEXT NOT NULL, value TEXT NOT NULL, event_id TEXT NOT NULL,
        PRIMARY KEY (name, value, event_id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS tags_event ON tags (event_id);
      CREATE TABLE IF NOT EXISTS files (hash TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, uploaded INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS file_owners (hash TEXT NOT NULL, pubkey TEXT NOT NULL, PRIMARY KEY (hash, pubkey));
      CREATE TABLE IF NOT EXISTS blocked (what TEXT NOT NULL, value TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (what, value));
    `);
  }

  close() { this.db.close(); }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = work(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  // Posts

  save(e: NostrEvent): SaveResult {
    return this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM events WHERE id = ?').get(e.id)) return 'duplicate';
      if (this.wasDeleted(e)) return 'deleted';
      const d = isAddressable(e.kind) ? tagValue(e, 'd') ?? '' : null;
      if (isReplaceable(e.kind) || d !== null) {
        const old = this.db.prepare('SELECT id, created_at FROM events WHERE pubkey = ? AND kind = ? AND d IS ?')
          .get(e.pubkey, e.kind, d) as { id: string; created_at: number } | undefined;
        if (old) {
          if (old.created_at > e.created_at || (old.created_at === e.created_at && old.id < e.id)) return 'outdated';
          this.remove(old.id);
        }
      }
      if (e.kind === DELETION) this.applyDeletion(e);
      const expires = Number(tagValue(e, 'expiration')) || null;
      this.db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(e.id, e.pubkey, e.created_at, e.kind, JSON.stringify(e.tags), e.content, e.sig, d, expires);
      const addTag = this.db.prepare('INSERT OR IGNORE INTO tags VALUES (?, ?, ?)');
      for (const [name, value] of e.tags) if (/^[a-zA-Z]$/.test(name) && value !== undefined && value.length <= 1024) addTag.run(name, value, e.id);
      return 'saved';
    });
  }

  remove(id: string) {
    this.db.prepare('DELETE FROM tags WHERE event_id = ?').run(id);
    return this.db.prepare('DELETE FROM events WHERE id = ?').run(id).changes > 0;
  }

  /** People can delete their own posts, and private messages that were sent to them. */
  private applyDeletion(e: NostrEvent) {
    for (const [name, value] of e.tags) {
      if (name === 'e') {
        const target = this.db.prepare('SELECT pubkey, kind, tags FROM events WHERE id = ?').get(value) as any;
        if (!target || target.kind === DELETION) continue;
        const sentToThem = target.kind === PRIVATE_MESSAGE && JSON.parse(target.tags).some((t: string[]) => t[0] === 'p' && t[1] === e.pubkey);
        if (target.pubkey === e.pubkey || sentToThem) this.remove(value);
      } else if (name === 'a' && value) {
        const [kind, pubkey, ...d] = value.split(':');
        if (pubkey !== e.pubkey) continue;
        const rows = this.db.prepare('SELECT id FROM events WHERE pubkey = ? AND kind = ? AND d IS ? AND created_at <= ?')
          .all(pubkey, Number(kind), isAddressable(Number(kind)) ? d.join(':') : null, e.created_at) as { id: string }[];
        for (const row of rows) this.remove(row.id);
      }
    }
  }

  private wasDeleted(e: NostrEvent) {
    const people = e.kind === PRIVATE_MESSAGE ? e.tags.filter((t) => t[0] === 'p').map((t) => t[1]) : [e.pubkey];
    const byId = this.db.prepare(`SELECT 1 FROM tags JOIN events ON events.id = tags.event_id
      WHERE name = 'e' AND value = ? AND kind = ${DELETION} AND pubkey IN (${people.map(() => '?').join(',') || 'NULL'})`).get(e.id, ...people);
    if (byId) return true;
    if (!isAddressable(e.kind) && !isReplaceable(e.kind)) return false;
    const address = `${e.kind}:${e.pubkey}:${isAddressable(e.kind) ? tagValue(e, 'd') ?? '' : ''}`;
    return !!this.db.prepare(`SELECT 1 FROM tags JOIN events ON events.id = tags.event_id
      WHERE name = 'a' AND value = ? AND kind = ${DELETION} AND pubkey = ? AND created_at >= ?`).get(address, e.pubkey, e.created_at);
  }

  /** Private messages are only returned to a signed-in person they were sent to. */
  find(f: Filter, signedIn: Iterable<string> = [], maxResults = 500): NostrEvent[] {
    const where: string[] = ['(expires IS NULL OR expires > ?)'];
    const args: SQLInputValue[] = [now()];
    const oneOf = (column: string, list: SQLInputValue[]) => {
      where.push(list.length ? `${column} IN (${list.map(() => '?').join(',')})` : '0');
      args.push(...list);
    };
    if (f.ids) oneOf('id', f.ids);
    if (f.authors) oneOf('pubkey', f.authors);
    if (f.kinds) oneOf('kind', f.kinds);
    if (f.since !== undefined) { where.push('created_at >= ?'); args.push(f.since); }
    if (f.until !== undefined) { where.push('created_at <= ?'); args.push(f.until); }
    for (const word of f.search?.split(/\s+/).filter(Boolean) ?? []) {
      where.push(`content LIKE ? ESCAPE '\\'`);
      args.push(`%${word.replace(/[\\%_]/g, '\\$&')}%`);
    }
    for (const key of Object.keys(f)) if (key[0] === '#') {
      const list = f[key as `#${string}`]!;
      where.push(list.length ? `id IN (SELECT event_id FROM tags WHERE name = ? AND value IN (${list.map(() => '?').join(',')}))` : '0');
      if (list.length) args.push(key[1], ...list);
    }
    const people = [...signedIn];
    where.push(`(kind != ${PRIVATE_MESSAGE}${people.length ? ` OR id IN (SELECT event_id FROM tags WHERE name = 'p' AND value IN (${people.map(() => '?').join(',')}))` : ''})`);
    args.push(...people, Math.min(f.limit ?? maxResults, maxResults));
    const rows = this.db.prepare(`SELECT id, pubkey, created_at, kind, tags, content, sig FROM events
      WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id ASC LIMIT ?`).all(...args) as any[];
    return rows.map((r) => ({ ...r, tags: JSON.parse(r.tags) }));
  }

  dropExpired() {
    const old = this.db.prepare('SELECT id FROM events WHERE expires <= ?').all(now()) as { id: string }[];
    this.transaction(() => old.forEach((r) => this.remove(r.id)));
    return old.length;
  }

  // Files

  file(hash: string) { return this.db.prepare('SELECT * FROM files WHERE hash = ?').get(hash) as FileRow | undefined; }

  addFile(row: FileRow, owner: string) {
    this.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO files VALUES (?, ?, ?, ?)').run(row.hash, row.type, row.size, row.uploaded);
      this.db.prepare('INSERT OR IGNORE INTO file_owners VALUES (?, ?)').run(row.hash, owner);
    });
  }

  /** Returns true when nobody else uploaded the same file, so it can be erased from disk. */
  dropFileOwner(hash: string, owner: string): 'not yours' | 'kept' | 'erase' {
    if (!this.db.prepare('DELETE FROM file_owners WHERE hash = ? AND pubkey = ?').run(hash, owner).changes) return 'not yours';
    if (this.db.prepare('SELECT 1 FROM file_owners WHERE hash = ?').get(hash)) return 'kept';
    this.dropFile(hash);
    return 'erase';
  }

  dropFile(hash: string) {
    this.db.prepare('DELETE FROM file_owners WHERE hash = ?').run(hash);
    this.db.prepare('DELETE FROM files WHERE hash = ?').run(hash);
  }

  bytesUsed(owner?: string) {
    const row = owner
      ? this.db.prepare('SELECT SUM(size) AS n FROM files JOIN file_owners USING (hash) WHERE pubkey = ?').get(owner)
      : this.db.prepare('SELECT SUM(size) AS n FROM files').get();
    return Number((row as any).n ?? 0);
  }

  // The owner's own block list, checked live so changes apply without a restart

  block(what: 'person' | 'post' | 'file', value: string) {
    this.db.prepare('INSERT OR IGNORE INTO blocked VALUES (?, ?, ?)').run(what, value, now());
  }
  unblock(what: 'person' | 'post' | 'file', value: string) {
    return this.db.prepare('DELETE FROM blocked WHERE what = ? AND value = ?').run(what, value).changes > 0;
  }
  isBlocked(what: 'person' | 'post' | 'file', value: string) {
    return !!this.db.prepare('SELECT 1 FROM blocked WHERE what = ? AND value = ?').get(what, value);
  }
}
