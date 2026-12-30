import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { app, setPrefs } from './app-state.ts';

/** People can ask their device for less movement, and everything here respects that. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const RIPPLES = '.primary, .plain, .icon, .pill, .side > a, .bottom > *, a.line.item, .tabs button, .menu > div button, .menu summary, .fake-input, .drop, .media-cover, .act';
/** A soft ring spreads out from wherever a button is pressed. */
function ripple(e: PointerEvent) {
  const on = (e.target as Element).closest?.(RIPPLES);
  if (!on || e.button || calm() || on.matches(':disabled')) return;
  const r = on.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const size = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
  const box = document.createElement('span'), ring = document.createElement('i');
  box.className = 'ripple';
  box.setAttribute('aria-hidden', 'true');
  Object.assign(ring.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px` });
  box.append(ring);
  on.append(box);
  const done = () => box.remove();
  ring.animate([{ transform: 'scale(.1)', opacity: 0.18 }, { opacity: 0.14, offset: 0.5 }, { transform: 'scale(1)', opacity: 0 }], { duration: 560, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.then(done, done);
}

export function showLook() {
  document.documentElement.dataset.look = app.prefs.look;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', app.prefs.look === 'dark' ? '#0e1822' : '#d3e7f6');
}
/** Changes between light and dark. The new look spreads out from the button that was pressed. */
export function switchLook(from: Element) {
  const change = () => { setPrefs({ look: app.prefs.look === 'dark' ? 'light' : 'dark' }); showLook(); };
  if (!document.startViewTransition || calm()) return change();
  const r = from.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(change).ready.then(() => {
    document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 520, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' });
  }).catch(() => { /* the look still changed, just without the effect */ });
}

export function startFeel() {
  showLook();
  addEventListener('pointerdown', ripple, { passive: true });
}

let drift = () => {};
/** Call when something was sent: the colours behind the app drift to new places. */
export const sent = () => drift();
export function Wallpaper() {
  const [step, setStep] = useState(0);
  useEffect(() => { drift = () => setStep((s) => s + 1); return () => { drift = () => {}; }; }, []);
  return <div className="wall" aria-hidden="true">{[0, 1, 2, 3].map((i) => <i key={i} className={`c${i} at${(i + step) % 4}`} />)}<b /></div>;
}

/** The highlight that slides to whichever tab or link is chosen. Goes first inside the row it belongs to. */
export function Glide() {
  const ref = useRef<HTMLElement>(null);
  const place = () => {
    const i = ref.current!, on = i.parentElement!.querySelector<HTMLElement>(':scope > [aria-pressed=true], :scope > [aria-current]');
    if (!on) { i.style.opacity = '0'; delete i.dataset.placed; return; }
    Object.assign(i.style, { opacity: '1', width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)` });
    if (!i.dataset.placed) { void i.offsetWidth; i.dataset.placed = ''; } // it only slides once it has been somewhere
  };
  useLayoutEffect(place);
  useEffect(() => { const watch = new ResizeObserver(place); watch.observe(ref.current!.parentElement!); return () => watch.disconnect(); }, []);
  return <i ref={ref} className="glide" aria-hidden="true" />;
}

/** A number that rolls up or down when it changes. */
export function Num({ n }: { n: number }) {
  const last = useRef({ n, way: '' });
  if (last.current.n !== n) last.current = { n, way: n > last.current.n ? 'up' : 'down' };
  return n ? <span className="num"><span key={n} className={last.current.way}>{n.toLocaleString()}</span></span> : null;
}
export const Sparks = () => <span className="sparks" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <i key={i} style={{ '--a': `${i * 45 + 12}deg` } as CSSProperties} />)}</span>;
