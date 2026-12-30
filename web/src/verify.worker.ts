import { verifyEvent } from 'nostr-tools/pure';

// Checking a signature takes a few milliseconds. Doing thousands of them here keeps the screen smooth.
onmessage = (m) => { let good = false; try { good = verifyEvent(m.data.e); } catch { /* not a real post */ } postMessage({ n: m.data.n, good }); };
