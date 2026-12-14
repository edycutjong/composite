'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CG_ATTR } from '@/lib/stocks';
import { clampSlide, deckKey, moveTo } from '@/lib/deck';
import { useHealth } from './Providers';

export interface DeckSlide { key: string; label: string; cls?: string; node: React.ReactNode }

/**
 * A browser pitch deck that is a document first: every slide is a full-height section in one scroll-snap column, so it
 * reads (and scrolls, and prints) with JavaScript off. With JavaScript: ←/→/space/PageUp/PageDown/Home/End, horizontal
 * swipe, a progress tape, `?s=N` deep links kept in the URL, and one entrance per slide (none under reduced motion).
 */
export function Deck({ slides }: { slides: DeckSlide[] }) {
  const root = useRef<HTMLElement>(null);
  const [cur, setCur] = useState(0);
  const [seen, setSeen] = useState<Set<number> | null>(null); // null until hydrated: nothing is hidden for no-JS readers
  const curRef = useRef(0);
  const n = slides.length;
  const health = useHealth();

  const els = () => Array.from(root.current?.querySelectorAll<HTMLElement>(':scope > .pk-slide') ?? []);
  const smooth = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const go = useCallback((i: number, animate = true) => {
    const t = els()[Math.min(n - 1, Math.max(0, i))];
    t?.scrollIntoView({ behavior: animate && smooth() ? 'smooth' : 'auto', block: 'start' });
  }, [n]);

  // deep link (?s=N, or #sN) → jump without animation; the landing slide counts as already seen
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('s') ?? (window.location.hash.startsWith('#s') ? window.location.hash : null);
    const i = clampSlide(q, n);
    curRef.current = i; setCur(i); setSeen(new Set([i]));
    if (i > 0) requestAnimationFrame(() => go(i, false));
    root.current?.focus({ preventScroll: true });
  }, [n, go]);

  // the cover's typed lines are visible text by default; the typing is an enhancement that this timer always ends,
  // so an engine whose animation clock never advances still ends with the full text on screen
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.dataset.typing = '';
    const t = window.setTimeout(() => { delete el.dataset.typing; }, 3400);
    return () => { window.clearTimeout(t); delete el.dataset.typing; };
  }, []);

  // the slide crossing the middle of the viewport is the current one
  useEffect(() => {
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) {
        const i = Number((e.target as HTMLElement).dataset.i);
        curRef.current = i; setCur(i);
        setSeen((s) => (s && !s.has(i) ? new Set(s).add(i) : s));
      }
    }, { root: root.current, rootMargin: '-45% 0px -45% 0px', threshold: 0 });
    els().forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (seen == null) return;
    const u = new URL(window.location.href);
    if (cur === 0) u.searchParams.delete('s'); else u.searchParams.set('s', String(cur + 1));
    u.hash = '';
    window.history.replaceState(window.history.state, '', u);
  }, [cur, seen]);

  // keys: one slide per press; on a slide taller than the screen, page through it first
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || ((e.key === ' ' || e.key === 'Enter') && t.closest('button, a, summary')))) return;
      const m = deckKey(e.key, e.shiftKey);
      if (!m) return;
      e.preventDefault();
      const s = els()[curRef.current];
      const r = s?.getBoundingClientRect();
      const H = window.innerHeight;
      if (r && m === 'next' && r.bottom > H + 8) { root.current?.scrollBy({ top: Math.min(r.bottom - H, H * 0.85), behavior: smooth() ? 'smooth' : 'auto' }); return; }
      if (r && m === 'prev' && r.top < -8) { root.current?.scrollBy({ top: Math.max(r.top, -H * 0.85), behavior: smooth() ? 'smooth' : 'auto' }); return; }
      go(moveTo(curRef.current, m, n));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [n, go]);

  // horizontal swipe = next / previous (vertical swipes scroll natively)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let x0 = 0, y0 = 0;
    const start = (e: TouchEvent) => { const p = e.touches[0]; if (p) { x0 = p.clientX; y0 = p.clientY; } };
    const end = (e: TouchEvent) => {
      const p = e.changedTouches[0];
      if (!p) return;
      const dx = p.clientX - x0, dy = p.clientY - y0;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) {
        if ((e.target as HTMLElement | null)?.closest('.strip, .pk-scroll')) return; // let horizontal strips scroll
        go(moveTo(curRef.current, dx < 0 ? 'next' : 'prev', n));
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchend', end); };
  }, [n, go]);

  const ages = (health?.stocks ?? []).map((s) => s.snapshot_age_s).filter((x): x is number => x != null);
  return (
    <main ref={root} className="deck" tabIndex={-1} data-js={seen ? '' : undefined} aria-roledescription="slide deck" aria-label="Composite — pitch deck">
      {slides.map((s, i) => (
        <section key={s.key} id={`s${i + 1}`} data-i={i} className={`pk-slide ${s.cls ?? ''} ${seen?.has(i) ? 'seen' : ''} ${i === cur ? 'cur' : ''}`}
          aria-roledescription="slide" aria-label={`${i + 1} of ${n}: ${s.label}`}>
          {s.node}
        </section>
      ))}
      <nav className="pk-bar" aria-label="Deck">
        <Link href="/" className="pk-home" aria-label="Composite — open the live app"><b>COMPOSITE</b><span>live app ↗</span></Link>
        <ol className="pk-tape" aria-label="Slides">
          {slides.map((s, i) => (
            <li key={s.key}>
              <a href={`#s${i + 1}`} aria-label={`Slide ${i + 1}: ${s.label}`} aria-current={i === cur ? 'step' : undefined} className={i < cur ? 'done' : ''}
                onClick={(e) => { e.preventDefault(); go(i); }}><span>{String(i + 1).padStart(2, '0')}</span></a>
            </li>
          ))}
        </ol>
        <span className="pk-count mono" aria-live="polite">{String(cur + 1).padStart(2, '0')} / {String(n).padStart(2, '0')}<em>{slides[cur]?.label}</em></span>
        <span className="pk-meta mono">
          <span className="pk-keys">← → · space · swipe · ⌘P</span>
          <span className={`livepill ${health?.mode === 'live' ? 'live' : ''}`}><i aria-hidden />{health == null ? 'checking feed…' : health.mode === 'live' ? `feed live · ${ages.length ? Math.max(...ages) : '–'} s` : health.mode === 'replay' ? 'feed paused · replay' : 'feed offline'}</span>
          <Link href="/judge">Judge’s guide</Link>
          <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a>
        </span>
      </nav>
    </main>
  );
}
