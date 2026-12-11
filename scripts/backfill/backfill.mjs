// WP-1 historical backfill — read-only, kitchen script (output → build/docs/BACKFILL.md as evidence).
// Weekend-dark windows (Sat 01:00 → Mon 09:00 UTC) of the last 4 weekends; Solana trades per mint via
// /onchain/networks/solana/tokens/{mint}/trades/range, paged by cursor; reference = /rwas/{id}/market_chart (hourly,
// aggregate INCLUDES Solana venues → "aggregate-referenced, coarse"). Hard call cap.
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const KEY = process.env.COINGECKO_API_KEY; if (!KEY) throw new Error('COINGECKO_API_KEY not set');
const B = 'https://pro-api.coingecko.com/api/v3';
const CAP = Number(process.env.BACKFILL_CAP || 11000);
const PAGE_CAP = Number(process.env.PAGE_CAP || 150); // per (mint, weekend)
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
const OTHER = ['apple', 'circle-internet-group', 'meta-platforms', 'coinbase', 'amazon', 'microsoft'];
const WEEKENDS = ['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05']; // Saturdays
let calls = 0;
const callLog = [];
async function g(p) {
  if (calls >= CAP) throw Object.assign(new Error('CAP'), { cap: true });
  calls++;
  for (let attempt = 0; attempt < 4; attempt++) {
    const t = Date.now();
    const r = await fetch(B + p, { headers: { 'x-cg-pro-api-key': KEY } });
    const txt = await r.text();
    callLog.push({ p: p.replace(/cursor=[^&]+/, 'cursor=…'), s: r.status, ms: Date.now() - t });
    if (r.status === 429 || r.status >= 500) { await new Promise((res) => setTimeout(res, 2000 * (attempt + 1))); continue; }
    try { return { status: r.status, body: JSON.parse(txt) }; } catch { return { status: r.status, body: null, text: txt.slice(0, 300) }; }
  }
  return { status: 429, body: null };
}
const save = (name, obj) => fs.writeFileSync(path.join(DIR, 'raw', name + '.json.gz'), zlib.gzipSync(JSON.stringify(obj)));
fs.mkdirSync(path.join(DIR, 'raw'), { recursive: true });

const keyBefore = (await g('/key')).body;
const result = { started_at: new Date().toISOString(), key_before: keyBefore?.current_total_monthly_calls, cap: CAP, page_cap: PAGE_CAP, stocks: {} };
const plan = [];
const mints = {};
for (const id of [...CORE, ...OTHER]) {
  const t = await g(`/rwas/${id}?tokens=true`);
  mints[id] = (t.body?.tokens || []).filter((x) => x.platforms?.solana).map((x) => ({ coin_id: x.id, mint: x.platforms.solana }));
  mints[id].sort((a, b) => (/xstock/.test(b.coin_id) ? 1 : 0) - (/xstock/.test(a.coin_id) ? 1 : 0));
}
// Priority: core primary (xStock) mints → core other mints → other stocks' xStock → their other mints.
const GROUPS = process.env.PRIMARY_ONLY ? [[CORE, 'primary'], [OTHER, 'primary']] : [[CORE, 'primary'], [CORE, 'rest'], [OTHER, 'primary'], [OTHER, 'rest']];
for (const group of GROUPS) {
  for (const id of group[0]) {
    const ms = group[1] === 'primary' ? mints[id].slice(0, 1) : mints[id].slice(1);
    for (const m of ms) for (const w of WEEKENDS) plan.push({ id, ...m, w });
  }
}
const charts = {};
let capped = false;
try {
  for (const id of [...CORE, ...OTHER]) {
    const mc = await g(`/rwas/${id}/market_chart?vs_currency=usd&days=31`);
    charts[id] = mc.body?.tokenized_prices || [];
    save(`chart-${id}`, mc.body);
  }
  const runJob = async (job) => {
    if (fs.existsSync(path.join(DIR, 'raw', `trades-${job.id}-${job.coin_id}-${job.w}.json.gz`))) { job.skipped = 'done-earlier'; return; }
    // Hour-stratified sample: every hour of the 56 h window gets its own /trades/range query (newest-first),
    // up to PAGES_PER_HOUR pages; a full last page marks the hour's count as a lower bound (page_full).
    const pph = CORE.includes(job.id) && job === plan.find((x) => x.id === job.id && x.coin_id === job.coin_id && x.w === job.w) && mints[job.id][0]?.mint === job.mint ? 3 : 1;
    const start = Math.floor(Date.parse(job.w + 'T01:00:00Z') / 1000);
    let rows = [], calls0 = calls, fullHours = 0, hours = [];
    for (let h = 0; h < 56; h++) {
      const from = start + h * 3600, to = from + 3600;
      let cursor = null, pages = 0, n = 0, full = false;
      for (;;) {
        const q = `/onchain/networks/solana/tokens/${job.mint}/trades/range?from=${from}&to=${to}&per_page=300${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`;
        const r = await g(q);
        pages++;
        if (r.status !== 200) { job.error = `${r.status} ${r.text || JSON.stringify(r.body).slice(0, 200)}`; break; }
        const d = r.body?.data || [];
        rows.push(...d); n += d.length;
        cursor = r.body?.meta?.next_cursor;
        if (!cursor || d.length < 300) break;
        if (pages >= pph) { full = true; break; }
      }
      if (full) fullHours++;
      hours.push({ h, from, n, pages, full });
      if (job.error) break;
    }
    job.pages_per_hour = pph; job.calls = calls - calls0; job.rows = rows.length; job.full_hours = fullHours; job.hours = hours;
    save(`trades-${job.id}-${job.coin_id}-${job.w}`, { job, rows });
    process.stdout.write(`${job.id} ${job.coin_id} ${job.w} calls=${job.calls} rows=${rows.length} full_hours=${fullHours}/56${job.error ? ' ERR ' + job.error : ''} total=${calls}\n`);
  };
  const queue = [...plan]; const W = Number(process.env.WORKERS || 2);
  await Promise.all(Array.from({ length: W }, async () => { while (queue.length) await runJob(queue.shift()); }));
} catch (e) { if (e.cap) { capped = true; console.log('CAP reached at', calls); } else throw e; }
const keyAfter = (await fetch(B + '/key', { headers: { 'x-cg-pro-api-key': KEY } }).then((r) => r.json()));
result.key_after = keyAfter.current_total_monthly_calls; result.calls = calls + 1; result.capped = capped; result.plan = plan; result.mints = mints;
result.finished_at = new Date().toISOString();
fs.writeFileSync(path.join(DIR, 'run.json'), JSON.stringify(result, null, 1));
fs.writeFileSync(path.join(DIR, 'calls.json'), JSON.stringify(callLog));
console.log('done calls', result.calls, 'key', result.key_before, '→', result.key_after, 'capped', capped);
