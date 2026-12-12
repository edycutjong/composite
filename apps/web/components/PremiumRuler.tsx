'use client';
import { useEffect, useState } from 'react';
import { sg } from './format';

/**
 * The only chart on the Guard screen: a horizontal ruler in bps. The fair price's uncertainty ±u is an ink bracket at 0,
 * the line L is a rule, the route's premium is a tick (red beyond the line). Scale fits all three plus margin.
 */
export function PremiumRuler({ premium, u, L, cap }: { premium: number | null; u: number | null; L: number | null; cap: number | null }) {
  // the viewBox follows the rendered width so labels keep their real size (no stretched text on phones)
  // callback ref: the div mounts only once data arrives, so observe it whenever it (re)appears
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    if (!box) return;
    setW(Math.max(260, Math.round(box.getBoundingClientRect().width)));
    const ro = new ResizeObserver(([e]) => { if (e) setW(Math.max(260, Math.round(e.contentRect.width))); });
    ro.observe(box); return () => ro.disconnect();
  }, [box]);
  if (premium == null || u == null || L == null) return null;
  const marks = [premium, u, -u, L, cap ?? 0, 0];
  const lo = Math.min(...marks) - 8, hi = Math.max(...marks) + 8;
  const pad = 18;
  const x = (b: number) => pad + ((b - lo) / (hi - lo)) * (W - 2 * pad);
  const beyond = premium > Math.min(L, cap ?? Infinity);
  const step = [5, 10, 20, 25, 50, 100, 200, 500].find((s) => ((hi - lo) / s) * 46 <= W - 2 * pad) ?? 1000;
  const ticks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  return (
    <div ref={setBox} className="ruler" role="img" aria-label={`premium ${sg(premium, 2)} bps; line ${L.toFixed(2)} bps; fair price uncertainty ±${u.toFixed(2)} bps`}>
      <svg viewBox={`0 0 ${W} 86`}>
        <line x1={pad} x2={W - pad} y1={46} y2={46} stroke="var(--ink)" strokeWidth={1} />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={46} y2={t === 0 ? 34 : 41} stroke="var(--ink)" strokeWidth={t === 0 ? 1.5 : 0.75} />
            <text x={x(t)} y={64} textAnchor="middle">{t === 0 ? 'fair' : `${t > 0 ? '+' : ''}${t}`}</text>
          </g>
        ))}
        {/* ±u bracket */}
        <path d={`M${x(-u)},30 v-6 H${x(u)} v6`} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
        {Math.abs(x(premium) - (x(-u) + x(u)) / 2) < 70
          ? (x(-u) > 84 ? <text x={x(-u) - 6} y={28} textAnchor="end">±u {u.toFixed(1)}</text> : <text x={x(u) + 6} y={22} textAnchor="start">±u {u.toFixed(1)}</text>)
          : <text x={(x(-u) + x(u)) / 2} y={18} textAnchor="middle">±u {u.toFixed(1)}</text>}
        {/* the line L */}
        <line x1={x(L)} x2={x(L)} y1={20} y2={58} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 3" />
        <text x={x(L)} y={80} textAnchor="middle">line {L.toFixed(1)}</text>
        {cap != null && cap < L ? <><line x1={x(cap)} x2={x(cap)} y1={24} y2={58} stroke="var(--ink)" strokeWidth={1} /><text x={x(cap)} y={80} textAnchor="middle">cap {cap}</text></> : null}
        {/* the route's premium */}
        <path d={`M${x(premium)},46 l-7,-14 h14 z`} fill={beyond ? 'var(--before)' : 'var(--ink)'} />
        <text className="tick-label" x={x(premium)} y={12} textAnchor="middle" style={{ fill: beyond ? 'var(--before)' : 'var(--ink)' }}>{sg(premium, 1)}</text>
      </svg>
    </div>
  );
}
