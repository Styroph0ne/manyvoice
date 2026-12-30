import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_POLICY } from '../shared/policy.ts';

/** Lets the app live on a plain website, such as GitHub Pages, that can't set its own security rules. */
const plainWebsite: Plugin = {
  name: 'plain-website', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: APP_POLICY }, injectTo: 'head-prepend' }],
  // The offline copy (sw.js) reads this to know what to keep.
  generateBundle(_, bundle) { this.emitFile({ type: 'asset', fileName: 'files.json', source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith('assets/'))) }); },
};

// Addresses are relative, so it works at example.org and at example.org/somewhere/.
export default defineConfig({ base: './', plugins: [react(), plainWebsite], build: { target: 'es2022', assetsInlineLimit: 0 }, server: { port: 5173 } });
