import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Everything a server owner can change. Defaults are safe for a small public server. */
export type Config = {
  name: string;
  description: string;
  /** How people can reach the owner. Shown publicly. Leave empty to stay private. */
  contact: string;
  host: string;
  port: number;
  /** The address people use, such as https://voice.example.org. Needed behind a proxy. */
  publicUrl: string;
  dataDir: string;
  webDir: string;
  /** Other servers new users of this one start with, as wss:// addresses. */
  suggestedServers: string[];
  /** If not empty, only these people (hex public keys) can post here. */
  onlyPeople: string[];
  /** Posts containing any of these words are refused here. */
  blockedWords: string[];
  /** What this server refuses. 'floods': the same message with a link from many accounts. 'all': also posts that read like scams. 'off': neither. */
  spam: 'floods' | 'all' | 'off';
  acceptFiles: boolean;
  maxFileBytes: number;
  maxBytesPerPerson: number;
  maxStorageBytes: number;
  maxPostBytes: number;
  /** From one internet address. */
  postsPerMinute: number;
  /** From one account, wherever it connects from. */
  postsPerMinutePerPerson: number;
  requestsPerMinute: number;
  /** Turn on only behind your own proxy, so its X-Forwarded-For header is trusted. */
  behindProxy: boolean;
};

const MB = 1024 * 1024;
export const defaults: Config = {
  name: 'A Manyvoice server',
  description: 'Part of an open social network with no single owner.',
  contact: '',
  host: '0.0.0.0',
  port: 4300,
  publicUrl: '',
  dataDir: 'data',
  webDir: resolve(import.meta.dirname, '../../web/dist'),
  suggestedServers: [],
  onlyPeople: [],
  blockedWords: [],
  spam: 'floods',
  acceptFiles: true,
  maxFileBytes: 100 * MB,
  maxBytesPerPerson: 1024 * MB,
  maxStorageBytes: 20 * 1024 * MB,
  maxPostBytes: 128 * 1024,
  postsPerMinute: 60,
  postsPerMinutePerPerson: 60,
  requestsPerMinute: 600,
  behindProxy: false,
};

export function loadConfig(path = process.env.MANYVOICE_CONFIG ?? 'manyvoice.config.json'): Config {
  const file = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const unknown = Object.keys(file).filter((k) => !(k in defaults));
  if (unknown.length) throw new Error(`Unknown setting in ${path}: ${unknown.join(', ')}`);
  const config: Config = { ...defaults, ...file };
  if (!['floods', 'all', 'off'].includes(config.spam)) throw new Error(`In ${path}, spam must be "floods", "all" or "off".`);
  if (process.env.PORT) config.port = Number(process.env.PORT);
  return config;
}
