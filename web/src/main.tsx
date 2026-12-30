import '@fontsource-variable/figtree';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { start } from './app-state.ts';
import { startFeel } from './feel.tsx';
import { startTaste } from './taste.ts';
import './styles.css';

startFeel();
start();
startTaste();
createRoot(document.getElementById('root')!).render(<App />);
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => { /* the app still works without it */ });
