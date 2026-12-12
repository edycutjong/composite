// Re-derive a time window IN MEMORY from the stored raw pages with the current (frozen) engine — the I8 path used by
// the calibration freeze and by any figure that must not depend on what the live deriver wrote earlier.
import fs from 'node:fs';
import path from 'node:path';
import { computeReference, finalizeSnapshot, type Reference, type SnapshotState, type VenueTable } from '@composite/engine';
import { readTick, type MintInfo, type RawTick } from './derive.js';
import { multAt, type MintMeta } from './mint.js';

export interface WinSnapshot extends Reference, SnapshotState { minute: number; usdc_usd: number | null; cg_aggregate: number | null; floor_bps: number }
export interface WinQuote { stock_id: string; minute: number; ts: string; size_usd: number; mint: string; in_amount: string; out_amount: string; eff: number | null; route: string[] }

/** Tick files whose minute lies in [from, to), in time order. Layout: raw/YYYY-MM-DD/HH/<minute>Z[ -n].json.gz */
export function tickFilesBetween(rawRoot: string, from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let h = new Date(Math.floor(from.getTime() / 3_600_000) * 3_600_000); h < to; h = new Date(h.getTime() + 3_600_000)) {
    const iso = h.toISOString();
    const dir = path.join(rawRoot, 'raw', iso.slice(0, 10), iso.slice(11, 13));
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort()) {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})Z/.exec(f);
      if (!m) continue;
      const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00Z`);
      if (t >= from.getTime() && t < to.getTime()) out.push(path.join(dir, f));
    }
  }
  return out;
}

export interface DeriveCtx {
  venues: VenueTable;
  mints: Record<string, MintInfo>;
  mintMeta: Map<string, MintMeta>;
  stocks?: string[];
  floorFor?: (stock: string) => number | undefined;
}

export function deriveTickFull(tick: RawTick, ctx: DeriveCtx, prev: Map<string, { P: number | null; ts: string }>): { snaps: WinSnapshot[]; quotes: WinQuote[] } {
  const recs = tick.records;
  const minute = Date.parse(tick.tick_start);
  const usdc: number | null = recs.find((r) => r.kind === 'usdc_usd' && r.status === 200)?.body?.['usd-coin']?.usd ?? null;
  const agg: Record<string, number> = Object.fromEntries((recs.find((r) => r.kind === 'rwa_markets' && r.status === 200)?.body ?? []).map((x: any) => [x.id, x.tokenized_market_data?.current_price]));
  const derivs = recs.filter((r) => r.kind === 'derivatives' && r.status === 200 && Array.isArray(r.body)).flatMap((r) => r.body);
  let stocks = [...new Set(recs.filter((r) => r.kind === 'tickers' && r.status === 200).map((r) => r.stock!))];
  if (ctx.stocks) stocks = stocks.filter((s) => ctx.stocks!.includes(s));
  const snaps: WinSnapshot[] = [];
  for (const id of stocks) {
    const pages = recs.filter((r) => r.kind === 'tickers' && r.stock === id && r.status === 200);
    const now = new Date(Math.max(...pages.map((r) => Date.parse(r.received_at ?? r.fetched_at))));
    const primary = ctx.mints[id]?.primary ?? null;
    const mm = primary ? ctx.mintMeta.get(primary) : undefined;
    const floor = ctx.floorFor?.(id);
    const ref = computeReference({
      stock_id: id, now, tickers: pages.flatMap((r) => r.body?.tickers ?? []), derivatives: derivs,
      solanaMints: (ctx.mints[id]?.solana ?? []).map((m) => m.mint), venues: ctx.venues,
      mintMeta: mm ? { mint: mm.mint, dec: mm.decimals, mult: String(multAt(mm, now.getTime() / 1000)) } : null,
      ...(floor != null ? { floorBps: floor } : {}),
    });
    const fin = finalizeSnapshot(ref, prev.get(id) ?? null);
    prev.set(id, { P: ref.P, ts: ref.ts });
    snaps.push({ ...ref, ...fin, minute, usdc_usd: usdc, cg_aggregate: agg[id] ?? null, floor_bps: floor ?? NaN });
  }
  const quotes: WinQuote[] = [];
  for (const q of recs.filter((r) => r.kind === 'jup_quote' && r.status === 200)) {
    if (ctx.stocks && !ctx.stocks.includes(q.stock!)) continue;
    const mm = q.mint ? ctx.mintMeta.get(q.mint) : undefined;
    const out = Number(q.body?.outAmount), inn = Number(q.body?.inAmount);
    let eff: number | null = null;
    if (mm && out > 0 && inn > 0 && usdc) eff = ((inn / 1e6) * usdc) / ((out * multAt(mm, Date.parse(q.fetched_at) / 1000)) / 10 ** mm.decimals);
    quotes.push({
      stock_id: q.stock!, minute, ts: q.fetched_at, size_usd: q.size_usd!, mint: q.mint!, in_amount: String(q.body?.inAmount), out_amount: String(q.body?.outAmount), eff,
      route: Array.isArray(q.body?.routePlan) ? q.body.routePlan.map((h: any) => h.swapInfo?.label ?? '?') : [],
    });
  }
  return { snaps, quotes };
}

/** Derive every tick in [from, to). `prev` carries the previous snapshot per stock (move_bps needs it). */
export function firstFilePerMinute(files: string[]): string[] {
  const byMinute = new Map<string, string>();
  const rank = (f: string) => Number(/-t(\d+)\.json\.gz$/.exec(f)?.[1] ?? -1);
  for (const f of files) {
    const k = f.replace(/-t\d+(?=\.json\.gz$)/, '');
    const cur = byMinute.get(k);
    if (cur == null || rank(f) < rank(cur)) byMinute.set(k, f);
  }
  return [...byMinute.values()].sort((a, b) => a.replace(/-t\d+/, '').localeCompare(b.replace(/-t\d+/, '')));
}

export function deriveWindow(rawRoot: string, from: Date, to: Date, ctx: DeriveCtx): { snaps: WinSnapshot[]; quotes: WinQuote[]; files: number; missing_minutes: number } {
  const prev = new Map<string, { P: number | null; ts: string }>();
  // warm-up: the minute before `from`, so the first minute's move is measurable
  for (const f of tickFilesBetween(rawRoot, new Date(from.getTime() - 120_000), from)) deriveTickFull(readTick(f), ctx, prev);
  // A restart can leave two files for one minute (base + '-tN'). Keep the base (the first written — the one the live
  // deriver stored) BEFORE deriving, so `prev` (the next minute's move) never comes from a dropped file.
  const files = firstFilePerMinute(tickFilesBetween(rawRoot, from, to));
  const snaps: WinSnapshot[] = [];
  const quotes: WinQuote[] = [];
  const seen = new Set<number>();
  const dup = new Set<string>(); // a restart can leave two files for one minute: the first one wins
  for (const f of files) {
    const r = deriveTickFull(readTick(f), ctx, prev);
    for (const s of r.snaps) { const k = `${s.stock_id}@${s.minute}`; if (!dup.has(k)) { dup.add(k); snaps.push(s); } }
    for (const q of r.quotes) { const k = `${q.stock_id}@${q.minute}@${q.size_usd}`; if (!dup.has(k)) { dup.add(k); quotes.push(q); } }
    if (r.snaps[0]) seen.add(r.snaps[0].minute);
  }
  const minutes = Math.round((to.getTime() - from.getTime()) / 60_000);
  return { snaps, quotes, files: files.length, missing_minutes: minutes - seen.size };
}
