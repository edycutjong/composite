// Print the derived reference for one raw tick file: pnpm tsx scripts/derive_one.ts <tick.json.gz> <state.json>
import fs from 'node:fs';
import { deriveTick, quoteEff, readTick } from '../apps/collector/src/derive.js';

const [file, statePath] = process.argv.slice(2);
const venues = JSON.parse(fs.readFileSync(new URL('../config/venues.json', import.meta.url), 'utf8'));
const state = JSON.parse(fs.readFileSync(statePath!, 'utf8'));
const tick = readTick(file!);
const usdc = tick.records.find((r) => r.kind === 'usdc_usd')?.body?.['usd-coin']?.usd ?? 1;
const agg = Object.fromEntries(
  (tick.records.find((r) => r.kind === 'rwa_markets')?.body ?? []).map((x: any) => [x.id, x.tokenized_market_data?.current_price]),
);
for (const r of deriveTick(tick, venues, state.mints)) {
  const q = tick.records.filter((x) => x.kind === 'jup_quote' && x.stock === r.stock_id && x.status === 200);
  const prem = q
    .map((x) => {
      const e = quoteEff(x, 8, usdc);
      return e && r.P ? `$${x.size_usd}:${((e / r.P - 1) * 1e4).toFixed(1)}` : '-';
    })
    .join(' ');
  console.log(
    `${r.stock_id.padEnd(22)} P=${r.P?.toFixed(3)} P_spot=${r.P_spot?.toFixed(3)} agg=${agg[r.stock_id]} u_raw=${r.u_raw_bps?.toFixed(1)}bps venues=${r.n_venues} classes=${r.n_classes} n_eff=${r.n_eff?.toFixed(2)} ref_age=${r.ref_age_s}s ${r.verdict}${r.reasons.length ? '(' + r.reasons.join(',') + ')' : ''} armed=${r.fill_armed} idOnly=${r.identity_only_excluded} uncl=${r.unclassified_venues.length} | premium_bps ${prem}`,
  );
  console.log('   counts', JSON.stringify(r.counts));
}
console.log('usdc', usdc);
