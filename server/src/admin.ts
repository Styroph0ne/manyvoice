import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { decode, npubEncode } from 'nostr-tools/nip19';
import { loadConfig } from './config.ts';
import { isHex64 } from '../../shared/protocol.ts';
import { Store } from './store.ts';

const HELP = `Run your server your way. These choices only affect this server.

  npm run admin -- stats
  npm run admin -- reports                  what people have reported
  npm run admin -- block-person <npub>      stop someone posting here
  npm run admin -- unblock-person <npub>
  npm run admin -- remove-post <note id>    remove a post and refuse it in future
  npm run admin -- remove-file <file hash>  erase a file and refuse it in future`;

/** Accepts either form of an ID: npub1…, note1… or plain hex. */
function toHex(id = ''): string {
  if (isHex64(id)) return id;
  const { type, data } = decode(id as string);
  const hex = type === 'nprofile' ? data.pubkey : type === 'nevent' ? data.id : type === 'npub' || type === 'note' ? data : null;
  if (!isHex64(hex)) throw new Error(`${id} is not a public ID`);
  return hex;
}

const config = loadConfig();
const store = new Store(config.dataDir);
const [command, id] = process.argv.slice(2);

if (command === 'stats') {
  const n = (sql: string) => (store.db.prepare(sql).get() as { n: number }).n;
  console.log(`People: ${n('SELECT COUNT(DISTINCT pubkey) AS n FROM events WHERE kind = 0')}`);
  console.log(`Posts: ${n('SELECT COUNT(*) AS n FROM events WHERE kind = 1')}`);
  console.log(`Files: ${n('SELECT COUNT(*) AS n FROM files')} using ${(store.bytesUsed() / 1048576).toFixed(1)} MB`);
} else if (command === 'reports') {
  const reports = store.find({ kinds: [1984], limit: 50 });
  if (!reports.length) console.log('No reports.');
  for (const r of reports) {
    const post = r.tags.find((t) => t[0] === 'e')?.[1];
    const person = r.tags.find((t) => t[0] === 'p')?.[1];
    console.log(`${new Date(r.created_at * 1000).toLocaleString()}  ${r.content || 'No reason given'}`);
    if (post) console.log(`  post ${post}: ${(store.find({ ids: [post] })[0]?.content ?? '(not on this server)').slice(0, 120)}`);
    if (person) console.log(`  by ${npubEncode(person)}`);
  }
} else if (command === 'block-person') { store.block('person', toHex(id)); console.log('They can no longer post on this server.'); }
else if (command === 'unblock-person') { console.log(store.unblock('person', toHex(id)) ? 'They can post here again.' : 'They were not blocked.'); }
else if (command === 'remove-post') { const hex = toHex(id); store.block('post', hex); console.log(store.remove(hex) ? 'Removed.' : 'It was not here, and will be refused.'); }
else if (command === 'remove-file') {
  const hash = toHex(id);
  store.block('file', hash);
  store.dropFile(hash);
  rmSync(join(config.dataDir, 'files', hash.slice(0, 2), hash), { force: true });
  console.log('Erased, and will be refused.');
} else console.log(HELP);
store.close();
