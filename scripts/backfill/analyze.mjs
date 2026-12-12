// Backfill analysis: weekend-dark Solana buys vs CoinGecko's hourly RWA aggregate (includes Solana → "aggregate-referenced, coarse").
// Prices from amounts (USDC leg × CoinGecko USDC/USD ÷ (stock amount × Token-2022 multiplier at t)); USDC-paired buys only.
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'mintmeta.json'), 'utf8')); // mint → {dec, mult, new_mult, new_mult_effective_ts}
const usdcChart = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, 'raw', 'chart-usd-coin.json.gz')))).prices;
const rd = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, 'raw', f))));
const interp = (series, tMs) => { // linear between hourly points
  let lo = null, hi = null;
  for (const p of series) { if (p[0] <= tMs) lo = p; if (p[0] >= tMs) { hi = p; break; } }
  if (!lo || !hi) return null; if (hi[0] === lo[0]) return lo[1];
  return lo[1] + (hi[1] - lo[1]) * (tMs - lo[0]) / (hi[0] - lo[0]);
};
const multAt = (m, tS) => (m.new_mult != null && m.new_mult_effective_ts && tS >= m.new_mult_effective_ts ? Number(m.new_mult) : Number(m.mult));
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] : null; };
const med = (xs) => q(xs, 0.5);
const files = fs.readdirSync(path.join(DIR, 'raw')).filter((f) => f.startsWith('trades-'));
const byStock = {};
for (const f of files) {
  const { job, rows } = rd(f);
  const chart = rd(`chart-${job.id}.json.gz`).tokenized_prices;
  const m = meta[job.mint]; if (!m) continue;
  const s = (byStock[job.id] ??= { buys: [], hours: {}, jobs: [], sellsN: 0, otherPairBuys: 0, usdcBuyPrints: 0, buyers: new Set(), txs: new Set() });
  s.jobs.push({ coin_id: job.coin_id, w: job.w, rows: job.rows, calls: job.calls, full_hours: job.full_hours });
  for (const d of rows) {
    const a = d.attributes; const t = Date.parse(a.block_timestamp);
    if (a.to_token_address !== job.mint) { if (a.from_token_address === job.mint) s.sellsN++; continue; }
    if (a.from_token_address !== USDC) { s.otherPairBuys++; continue; }
    s.usdcBuyPrints++;
    if (s.txs.has(a.tx_hash)) continue; s.txs.add(a.tx_hash); // one trade per tx_hash (first print)
    const usdc = interp(usdcChart, t) ?? 1; const ref = interp(chart, t);
    const shares = Number(a.to_token_amount) * multAt(m, t / 1000);
    if (!ref || !(shares > 0)) continue;
    const px = Number(a.from_token_amount) * usdc / shares;
    const prem = (px / ref - 1) * 1e4;
    if (!Number.isFinite(prem) || Math.abs(prem) > 2000) continue; // > 20 % = mispriced print, excluded and counted below
    const usd = Number(a.from_token_amount) * usdc;
    s.buys.push({ t, prem, usd, w: job.w });
    s.buyers.add(a.tx_from_address);
    const hk = new Date(Math.floor(t / 3.6e6) * 3.6e6).toISOString();
    (s.hours[hk] ??= []).push(prem);
  }
}
const out = {};
for (const [id, s] of Object.entries(byStock)) {
  const hourMeds = Object.entries(s.hours).filter(([, v]) => v.length >= 5).map(([h, v]) => ({ h, med: med(v), n: v.length }));
  const wkMed = med(hourMeds.map((x) => x.med));
  const disloc = hourMeds.filter((x) => x.med >= wkMed + 25);
  const levelAll = med(s.buys.map((b) => b.prem));
  const dislocAltBaseline = hourMeds.filter((x) => x.med >= levelAll + 25).length; // sensitivity: baseline = level
  const level = med(s.buys.map((b) => b.prem));
  const verdict = disloc.length >= 5 ? 'GO' : (disloc.length >= 1 || level >= 20) ? 'RE-SCOPE' : 'DROP-CANDIDATE';
  out[id] = { buys_usdc_sampled: s.buys.length, dislocation_hours_baseline_level: dislocAltBaseline, other_pair_buy_share: s.otherPairBuys / (s.otherPairBuys + s.usdcBuyPrints), distinct_buyers_sampled: s.buyers.size, sells_sampled: s.sellsN, other_pair_buys: s.otherPairBuys,
    hours_with_5plus_buys: hourMeds.length, level_bps: level, level_usd_on_5k: level == null ? null : level / 1e4 * 5000,
    prem_p10: q(s.buys.map((b) => b.prem), 0.1), prem_p90: q(s.buys.map((b) => b.prem), 0.9), weekend_median_of_hourly_bps: wkMed,
    dislocation_hours: disloc.length, worst_hours: disloc.sort((a, b) => b.med - a.med).slice(0, 5),
    size_usd_p50: q(s.buys.map((b) => b.usd), 0.5), size_usd_p90: q(s.buys.map((b) => b.usd), 0.9), size_usd_max: q(s.buys.map((b) => b.usd), 1),
    per_weekend_level: Object.fromEntries([...new Set(s.buys.map((b) => b.w))].sort().map((w) => [w, med(s.buys.filter((b) => b.w === w).map((b) => b.prem))])),
    jobs: s.jobs, verdict };
}
fs.writeFileSync(path.join(DIR, 'analysis.json'), JSON.stringify(out, null, 1));
for (const [id, r] of Object.entries(out)) console.log(id.padEnd(22), 'altDisloc', r.dislocation_hours_baseline_level, 'otherPairShare', r.other_pair_buy_share.toFixed(3), 'buys', r.buys_usdc_sampled, 'buyers', r.distinct_buyers_sampled, 'level', r.level_bps?.toFixed(1), 'p10/p90', r.prem_p10?.toFixed(1), r.prem_p90?.toFixed(1), 'wkMed', r.weekend_median_of_hourly_bps?.toFixed(1), 'disloc', r.dislocation_hours, 'size p50/p90', r.size_usd_p50?.toFixed(0), r.size_usd_p90?.toFixed(0), r.verdict, JSON.stringify(r.per_weekend_level));
