import { loadConfig } from './config.ts';
import { startServer } from './server.ts';

const config = loadConfig();
const server = await startServer(config);
console.log(`${config.name} is running at ${config.publicUrl || `http://localhost:${server.port}`}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, async () => { await server.stop(); process.exit(0); });
