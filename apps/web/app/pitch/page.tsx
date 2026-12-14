import type { Metadata } from 'next';
import Link from 'next/link';
import receiptsJson from '../../../../fixtures/receipts.json';
import heroJson from '../../../../fixtures/hero-refusal.json';
import benchJson from '../../../../docs/bench.json';
import { Deck, type DeckSlide } from '@/components/Deck';
import { fx, hhmmss, sg, usd, usd0, utc } from '@/components/format';
import { PremiumRuler } from '@/components/PremiumRuler';
import { CountUp, LiveQuote, ReceiptChecks, ReplayCheck, type GuardReq } from '@/components/Proof';
import { TapeLines } from '@/components/TapeStrip';
import { bpsVs, SESSION_UTC, statusTally, venueSpread, weekPos } from '@/lib/deck';
import { QR } from '@/lib/qr';
import { loadHealth, loadIntegrations, loadSnapshot, loadTape } from '@/lib/server/evidence';
import { CG_ATTR, STOCKS, stockById } from '@/lib/stocks';
import './pitch.css';

export const metadata: Metadata = {
  title: 'Pitch — Composite',
  description: 'The swap that refuses to overpay while NYSE sleeps: a 12-slide browser deck with live data from the Composite app. Powered by CoinGecko API.',
};
export const dynamic = 'force-dynamic';

const REPO = 'https://github.com/edycutjong/composite';
const R = receiptsJson as any[];
const T1 = R.find((r) => r.kind === 'T1')!;
const T2 = R.find((r) => r.kind === 'T2')!;
const H = heroJson as any;
const HR = H.result;
const HS = H.snapshot;
const BENCH = benchJson as any;
const LIVE_HTTP = (BENCH.http as any[]).find((h) => String(h.label).startsWith('guard verdict, live'));
const REPLAY: GuardReq = { stock: H.stock, size_usd: H.size_usd, mode: 'replay', at: HS.ts_minute };
const LIVE: GuardReq = { stock: 'nvidia', size_usd: 500, mode: 'live' };
const tk = (id: string) => stockById(id)?.ticker ?? id;
const short = (s: string, a = 8, b = 6) => `${s.slice(0, a)}…${s.slice(-b)}`;
const STATUS: Record<string, string> = { 'stale-age': 'stale', 'flag-stale': 'flagged stale', 'low-volume': 'thin volume', unclassified: 'unclassified', 'flag-anomaly': 'anomaly flag', 'wide-spread': 'wide spread', outlier: 'outlier', 'no-price': 'no price' };

function Label({ n, children }: { n: number; children: React.ReactNode }) {
  return <p className="pk-label mono rv" style={{ ['--d' as string]: 0 }}><span>№ {String(n).padStart(2, '0')}</span>{children}</p>;
}
const d = (i: number) => ({ ['--d' as string]: i }) as React.CSSProperties;

/** A cream ticker band of real recorded tape lines (from /api/tape), looping left; static under reduced motion. */
function Marquee({ lines, stock }: { lines: any[]; stock: string }) {
  if (!lines.length) return null;
  const row = (hidden: boolean) => (
    <span className="pk-mq-run" aria-hidden={hidden || undefined}>
      {lines.map((l) => (
        <span key={l.tx + hidden} className={`pk-mq-ln ${l.beyond ? 'b' : ''}`}>
          {hhmmss(l.ts)} BUY {fx(l.price, 2)} <i>{sg(l.dev_bps, 1)} bps</i>{l.beyond && <em>WOULD REFUSE</em>}
        </span>
      ))}
    </span>
  );
  return (
    <div className="pk-mq" role="img" aria-label={`Recorded Solana buys of ${tk(stock)}, each printed against the fair price of its minute`}>
      <span className="pk-mq-tag mono">THE TAPE · {tk(stock)}</span>
      <div className="pk-mq-track">{row(false)}{row(true)}</div>
    </div>
  );
}

/** Mon–Sun × 24 h UTC: the NYSE regular session in ink, the hours Solana trades alone hatched, and "now". */
function WeekRibbon({ now, regime }: { now: Date; regime: string | null }) {
  const W = 1000, L = 64, top = 58, rh = 34, gap = 8;
  const x = (h: number) => L + (h / 24) * (W - L - 8);
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const p = weekPos(now);
  const y = (i: number) => top + i * (rh + gap);
  return (
    <svg className="pk-week" viewBox={`0 0 ${W} ${top + 7 * (rh + gap)}`} role="img" aria-label="A week in UTC: the NYSE regular session is 14:30 to 21:00 on weekdays; every other hour, tokenized stocks trade on Solana with no session price to anchor them.">
      <defs>
        <pattern id="pk-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" className="wk-hl" /></pattern>
      </defs>
      {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => <text key={h} x={x(h)} y={22} textAnchor="middle" className="wk-t">{String(h).padStart(2, '0')}</text>)}
      {days.map((dn, i) => (
        <g key={dn}>
          <text x={0} y={y(i) + rh / 2 + 5} className="wk-d">{dn}</text>
          <rect x={x(0)} y={y(i)} width={x(24) - x(0)} height={rh} className="wk-off" />
          {(SESSION_UTC.days as readonly number[]).includes(i) && <rect x={x(SESSION_UTC.from)} y={y(i)} width={x(SESSION_UTC.to) - x(SESSION_UTC.from)} height={rh} className="wk-on" />}
        </g>
      ))}
      <text x={x(SESSION_UTC.from) + 8} y={y(0) + rh / 2 + 5} className="wk-on-t">NYSE · NBBO</text>
      <line x1={x(p.hour)} x2={x(p.hour)} y1={y(p.day) - 6} y2={y(p.day) + rh + 6} className="wk-now" />
      <text x={x(p.hour) + (p.hour > 18 ? -8 : 8)} y={y(p.day) - 9} textAnchor={p.hour > 18 ? 'end' : 'start'} className="wk-now-t">now · {now.toISOString().slice(11, 16)} UTC{regime ? ` · ${regime}` : ''}</text>
    </svg>
  );
}

/** Where each constituent printed, in bps from the fair price: venues that vote above the rule, Solana venues below it. */
function VenuePlot({ rows, P, u, cg }: { rows: any[]; P: number; u: number | null; cg: number | null }) {
  const Rg = 80, W = 760, x0 = 40, x1 = W - 40, ax = 178;
  const x = (b: number) => x0 + ((b + Rg) / (2 * Rg)) * (x1 - x0);
  const { eligible, solana } = venueSpread(rows, P, Rg);
  const wmax = Math.max(1e-9, ...eligible.map((e) => e.w));
  const stack = new Map<number, number>();
  const cgb = bpsVs(cg, P);
  const clip = (arr: typeof eligible, s: -1 | 1) => arr.filter((e) => e.clipped === s).length;
  return (
    <svg className="pk-plot" viewBox={`0 0 ${W} 312`} role="img" aria-label={`${eligible.length} venue prices that vote in the fair price, plotted in bps from it, and ${solana.length} Solana venue prices left out.`}>
      {u != null && <><path d={`M${x(-u)},44 v-8 H${x(u)} v8`} className="pl-br" /><text x={x(0)} y={28} textAnchor="middle" className="pl-t">± u {u.toFixed(1)} bps</text></>}
      <line x1={x(0)} x2={x(0)} y1={40} y2={262} className="pl-fair" />
      {eligible.map((e, i) => { const h = 12 + 100 * Math.sqrt(Math.max(0, e.w) / wmax); return <line key={`e${i}`} x1={x(e.bps)} x2={x(e.bps)} y1={ax} y2={ax - h} className="pl-v" />; })}
      <line x1={x0} x2={x1} y1={ax} y2={ax} className="pl-ax" />
      {[-80, -40, 0, 40, 80].map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={ax} y2={ax + 6} className="pl-ax" /><text x={x(t)} y={ax + 20} textAnchor="middle" className="pl-t">{t === 0 ? 'fair' : `${t > 0 ? '+' : '−'}${Math.abs(t)}`}</text></g>)}
      {solana.map((s, i) => { const b = Math.round(x(s.bps) / 9); const k = stack.get(b) ?? 0; stack.set(b, k + 1); return k < 6 ? <circle key={`s${i}`} cx={x(s.bps)} cy={ax + 34 + k * 10} r={4} className="pl-s" /> : null; })}
      {[...stack].filter(([, k]) => k > 6).map(([b, k]) => <text key={`m${b}`} x={b * 9} y={ax + 34 + 6 * 10 + 6} textAnchor="middle" className="pl-t">+{k - 6}</text>)}
      {cgb != null && Math.abs(cgb) <= Rg && <><path d={`M${x(cgb)},${ax - 1} l-6,-11 h12 z`} className="pl-cg" /></>}
      {clip(eligible, 1) + clip(solana, 1) > 0 && <text x={x1} y={ax - 8} textAnchor="end" className="pl-t">{clip(eligible, 1) + clip(solana, 1)} beyond +{Rg} ›</text>}
      {clip(eligible, -1) + clip(solana, -1) > 0 && <text x={x0} y={ax - 8} className="pl-t">‹ {clip(eligible, -1) + clip(solana, -1)} beyond −{Rg}</text>}
      <text x={x0} y={304} className="pl-t">↑ {eligible.length} prices that vote (height = weight) · ↓ {solana.length} Solana venues, left out{cgb != null ? ' · ▲ CoinGecko' : ''}</text>
    </svg>
  );
}

export default async function Page() {
  const now = new Date();
  const [health, tape, snap, integ] = await Promise.all([loadHealth(), loadTape(90), loadSnapshot('nvidia'), loadIntegrations('nvidia')]);
  const rep = tape?.report ?? null;
  const B = rep?.body ?? null;
  const T = B?.tape?.total ?? null;
  const tapeStock: string = tape?.stock?.id ?? 'nvidia';
  const S = B?.tape?.[tapeStock] ?? null;
  const allLines: any[] = tape?.lines ?? [];
  const ai = Math.max(0, allLines.findIndex((l) => l.ts === tape?.anchor));
  const stripLines = allLines.slice(Math.max(0, ai - 3), ai + 5);
  const mqLines = allLines.slice(Math.max(0, ai - 3), ai + 3);
  const persona = B?.persona?.all ?? null;
  const sn = snap?.snapshot ?? null;
  const tally = statusTally(sn?.counts);
  const acc = B?.accuracy ?? null;
  const cgbps = sn ? bpsVs(sn.P, sn.cg_aggregate) : null;
  const fed: any[] = integ?.fed_snapshot?.endpoints ?? [];
  const regime: string | null = sn?.regime ?? null;
  const hp = H.snapshot;

  const slides: DeckSlide[] = [
    {
      key: 'cover', label: 'The swap that refuses', cls: 'pk-cover', node: (
        <>
          <Marquee lines={mqLines} stock={tapeStock} />
          <div className="pk-wrap pk-cover-grid">
            <div className="pk-cover-copy">
              <p className="pk-eyebrow mono rv" style={d(0)}>Superteam Earn · Long Tail × CoinGecko · Trading &amp; Financial Markets</p>
              <h1 className="pk-h1 rv" style={d(1)}>The swap that <span className="pk-stampword">refuses</span> to overpay while NYSE sleeps.</h1>
              <p className="pk-sub rv" style={d(2)}>{new Date(hp.ts_minute).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}, {hhmmss(hp.ts_minute).slice(0, 5)} UTC. The recorded Jupiter quote for a {usd0(H.size_usd)} MSTRx buy on Solana sat <b>{usd(HR.premium_usd)} above the fair price</b> — <b>{usd(HR.gap_usd)} past its own line</b>. Composite stamps it REFUSED, and shows the arithmetic.</p>
              <div className="pk-ctas rv" style={d(3)}>
                <a className="btn" href={REPO} target="_blank" rel="noreferrer">GitHub ↗</a>
                <Link className="btn" href="/judge">Judge’s guide</Link>
                <Link className="btn solid" href="/">Open the live Guard →</Link>
              </div>
              <p className="pk-proof mono rv" style={d(4)}>2 mainnet receipts · re-check any at /verify · Solana venues never vote · MIT</p>
            </div>
            <div className="slip pk-tty-slip rv" style={d(2)}>
              <div className="slip-row"><p className="pk-sliph">Intent · {tk(H.stock)} · buy {usd0(H.size_usd)}</p><span className="mono muted pk-small">{utc(hp.ts_minute)} · {hp.regime}</span></div>
              <pre className="pk-tty" aria-label="The guard's answer to the recorded minute">
                {[
                  `$ curl -s https://composite.edycu.dev/api/guard \\`,
                  `  -d '{"stock":"${REPLAY.stock}","size_usd":${REPLAY.size_usd},`,
                  `       "mode":"replay","at":"${REPLAY.at}"}'`,
                  `fair     $${fx(hp.P, 2)} ± ${fx(hp.u_bps, 2)} bps · ${hp.n_venues} venues`,
                  `route    ${(H.quote.route as string[]).length} hops · ${[...new Set(H.quote.route as string[])].join(', ')}`,
                  `paid     ${sg(HR.premium_bps, 2)} bps = ${usd(HR.premium_usd)} over fair`,
                  `line     ${fx(HR.L_bps, 2)} = u ${fx(HR.u_bps, 2)} + move ${fx(HR.move_bps, 2)} + usual ${fx(HR.structural_bps, 2)}`,
                  `verdict  ${HR.verdict} · ${usd(HR.gap_usd)} past the line`,
                ].map((t, i, a) => <span key={i} className={`ln ${i === a.length - 1 ? 'v' : ''}`} style={{ ['--n' as string]: t.length, ['--t' as string]: `${600 + i * 260}ms` } as React.CSSProperties}>{t}</span>)}
              </pre>
              <div className="pk-tty-foot">
                <ReplayCheck req={REPLAY} pinned={{ verdict: HR.verdict, gap_bps: HR.gap_bps }} />
                <span className="stamp refused pk-cover-stamp" aria-hidden>REFUSED</span>
              </div>
            </div>
          </div>
        </>
      ),
    },
    {
      key: 'problem', label: 'NYSE keeps hours', node: (
        <div className="pk-wrap pk-two">
          <div>
            <Label n={2}>The problem</Label>
            <h2 className="pk-h2 rv" style={d(1)}>NYSE keeps hours. Solana doesn’t.</h2>
            <p className="pk-lede rv" style={d(2)}>Tokenized US stocks trade on Solana around the clock; their home market has a 6.5-hour weekday session. Off it there is no NBBO and no order-protection rule — <b>the swap fills at whatever the pool says</b>.</p>
            <p className="pk-note rv" style={d(3)}>In session, Reg NMS Rule 611 protects the order. Off-session, no onchain-stock swap we found checks its route against a cross-venue price.</p>
          </div>
          <div className="rv" style={d(2)}>
            <WeekRibbon now={now} regime={regime} />
            <p className="pk-cap mono pk-small">hatched: Solana trades the stock with no session price and no order-protection rule{B?.window?.label ? ` · the Tape’s window: ${B.window.label}` : ''}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'tape', label: 'What buyers paid', node: (
        <div className="pk-wrap">
          <Label n={3}>The Tape · {B ? `${utc(B.window.from)} → ${utc(B.window.to)} · out-of-sample` : 'no report yet'}</Label>
          <h2 className="pk-h2 rv" style={d(1)}>What Solana buyers paid while NYSE was closed.</h2>
          {T ? (
            <>
              <div className="pk-figs rv" style={d(2)}>
                <div><span>trades past the usual-cost line</span><b className="display"><CountUp value={T.flagged} fmt="int" /></b><span>of {T.lined.toLocaleString('en-US')} lined quiet buys ({fx(T.flagged_pct_of_lined, 1)} %)</span></div>
                <div><span>dollars beyond the line</span><b className="display"><CountUp value={T.usd_beyond_line} fmt="usd" /></b><span>small buyers, small gaps: median buy {usd(persona?.usd_p50)}</span></div>
                <div><span>paid above the fair price</span><b className="display"><CountUp value={T.usd_above_fair} fmt="usd" /></b><span>gross, on {usd0(T.usd_volume_quiet)} of quiet buys · median {sg(T.median_gross_bps, 2)} bps</span></div>
              </div>
              <div className="strip pk-scroll rv" style={d(3)} tabIndex={0} aria-label={`${tk(tapeStock)} tape strip around the latest flagged buy; scroll sideways`}>
                <TapeLines lines={stripLines} anchor={tape?.anchor ?? null} />
              </div>
              <p className="pk-cap rv" style={d(4)}>{tk(tapeStock)}: {S?.buys?.toLocaleString('en-US')} buys, {S?.flagged} flagged · {persona?.distinct_wallets?.toLocaleString('en-US')} wallets in all · report printed {utc(rep.generated_at)}{B.window.closed ? '' : ', a snapshot; the full-weekend re-run replaces it'} · <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>
            </>
          ) : <p className="pk-lede">The tape report is not reachable right now — open <Link href="/tape">/tape</Link>; never a stand-in figure.</p>}
        </div>
      ),
    },
    {
      key: 'fair', label: 'One fair price', node: (
        <div className="pk-wrap">
          <Label n={4}>The fair price · NVDAx · {sn ? `snapshot ${utc(sn.ts_minute)} · ${sn.age_s} s old when this page was printed` : 'snapshot unavailable'}</Label>
          <h2 className="pk-h2 rv" style={d(1)}>One fair price. Every Solana venue left out.</h2>
          {sn ? (
            <div className="pk-fair-grid">
              <div className="rv" style={d(2)}><VenuePlot rows={snap.constituents} P={sn.P} u={sn.u_bps} cg={sn.cg_aggregate} /></div>
              <div className="pk-fair-side rv" style={d(3)}>
                <p className="pk-big display">${fx(sn.P, 2)}</p>
                <p className="mono pk-band">± {fx(sn.u_bps, 1)} bps · n_eff {fx(sn.n_eff, 1)} · {sn.n_classes} classes</p>
                <ul className="pk-ledger mono">
                  <li><span>CoinGecko tickers this minute</span><b>{tally.total}</b></li>
                  <li><span>vote (fresh, non-Solana)</span><b>{tally.eligible}</b></li>
                  <li className="sol"><span>Solana venues — left out</span><b>{tally.solana}</b></li>
                  <li><span>quarantined: {tally.parts.slice(0, 4).map((p) => `${STATUS[p.key] ?? p.key} ${p.n}`).join(' · ')}{tally.parts.length > 4 ? ' · …' : ''}</span><b>{tally.quarantined}</b></li>
                  <li><span>CoinGecko’s own aggregate</span><b>{usd(sn.cg_aggregate)} ({sg(cgbps, 1)} bps)</b></li>
                </ul>
                <p className="pk-cap">A weighted median: an NBBO-<i>style</i> reference, not a best bid and offer. A Solana pool must not validate itself. <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>
              </div>
            </div>
          ) : <p className="pk-lede">No stored snapshot is reachable right now; the Guard at <Link href="/">/</Link> says why.</p>}
        </div>
      ),
    },
    {
      key: 'line', label: 'The line', node: (
        <div className="pk-wrap">
          <Label n={5}>The guard · the recorded {tk(H.stock)} {usd0(H.size_usd)} minute · {utc(hp.ts_minute)}</Label>
          <h2 className="pk-h2 rv" style={d(1)}>Past the line it says no — and prices the gap.</h2>
          <div className="pk-line-grid">
            <div className="slip rv" style={d(2)}>
              <div className="slip-row"><h3>{tk(H.stock)} · buy {usd0(H.size_usd)} · {(H.quote.route as string[]).length} hops</h3><span className="stamp refused pk-line-stamp">REFUSED</span></div>
              <ul className="pk-ledger mono pk-formula">
                <li><span>u · the fair price’s own uncertainty</span><b>{fx(HR.u_bps, 2)}</b></li>
                <li><span>move · the reference’s latest move</span><b>{fx(HR.move_bps, 2)}</b></li>
                <li><span>usual · this route’s frozen cost at {usd0(H.size_usd)}</span><b>{fx(HR.structural_bps, 2)}</b></li>
                <li><span>τ · your tolerance</span><b>{fx(HR.tau_bps, 2)}</b></li>
                <li className="sum"><span>the line, bps</span><b>{fx(HR.L_bps, 2)}</b></li>
                <li className="sum"><span>the quote’s premium over fair</span><b>{fx(HR.premium_bps, 2)} = {usd(HR.premium_usd)}</b></li>
                <li className="gap"><span>beyond the line</span><b>{sg(HR.gap_bps, 2)} = {usd(HR.gap_usd)}</b></li>
              </ul>
              <PremiumRuler premium={HR.premium_bps} u={HR.u_bps} L={HR.L_bps} cap={null} />
            </div>
            <ul className="pk-states rv" style={d(3)}>
              <li><span className="stamp armed pk-mini">FILL</span><span>inside the line; the line becomes Jupiter’s min-out</span></li>
              <li><span className="stamp refused pk-mini">REFUSE:USUAL</span><span>dearer than usual for this route, past u + move</span></li>
              <li><span className="stamp refused pk-mini">REFUSE:POLICY</span><span>over the cap you set</span></li>
              <li><span className="stamp neutral pk-mini">STALE</span><span>quote over 30 s old, or fair price over 150 s</span></li>
              <li><span className="stamp neutral pk-mini">NO_REFERENCE</span><span>venues disagree, too few, or perps over a third</span></li>
            </ul>
          </div>
        </div>
      ),
    },
    {
      key: 'receipts', label: 'Mainnet receipts', node: (
        <div className="pk-wrap">
          <Label n={6}>On chain · Solana mainnet · both signed by a human on 12 Dec 2026</Label>
          <h2 className="pk-h2 rv" style={d(1)}>Don’t trust the stamp. Re-check it.</h2>
          <div className="pk-rcpts">
            {[T1, T2].map((r, i) => (
              <div key={r.signature} className="slip rv" style={d(2 + i)}>
                <div className="slip-row"><h3>{r.kind === 'T1' ? 'T1 · swap + memo' : 'T2 · refusal, memo only'}</h3><span className={`stamp pk-mid ${r.verdict === 'FILL' ? 'filled' : 'refused'}`}>{r.verdict === 'FILL' ? 'FILLED' : 'REFUSED · POLICY'}</span></div>
                <ul className="pk-ledger mono">
                  <li><span>{tk(r.stock)} · buy {usd(r.size_usd, 0)} · snapshot {hhmmss(r.snapshot_minute).slice(0, 5)} UTC</span><b>slot {Number(r.slot).toLocaleString('en-US')}</b></li>
                  <li><span>premium vs fair</span><b>{sg(r.decision_inputs.premium_bps, 2)} bps</b></li>
                  {r.kind === 'T1'
                    ? <><li><span>the line (→ min-out {Number(r.decision_inputs.min_out).toLocaleString('en-US')} raw)</span><b>{fx(r.decision_inputs.L, 2)} bps</b></li>
                      <li><span>{Number(r.fill.usdc_spent_raw).toLocaleString('en-US')} raw USDC in → raw NVDAx out</span><b>{Number(r.fill.stock_received_raw).toLocaleString('en-US')}</b></li></>
                    : <><li><span>your cap (usual line {fx(r.decision_inputs.L, 2)})</span><b>{fx(r.decision_inputs.cap, 2)} bps</b></li>
                      <li><span>a refusal builds no swap</span><b>memo only</b></li></>}
                  <li><span>transaction size</span><b>{r.bytes} B</b></li>
                </ul>
                <p className="hash pk-memo">{r.memo_onchain}</p>
                <a className="pk-ext mono" href={r.solscan} target="_blank" rel="noreferrer">{short(r.signature, 10, 6)} on Solscan ↗</a>
              </div>
            ))}
          </div>
          <div className="rv" style={d(4)}>
            <ReceiptChecks items={[{ sig: T1.signature, label: 'T1', n: 17 }, { sig: T2.signature, label: 'T2', n: 13 }]} />
          </div>
        </div>
      ),
    },
    {
      key: 'live', label: 'Live, right now', node: (
        <div className="pk-wrap pk-two">
          <div>
            <Label n={7}>Live · a fresh Jupiter quote, judged on this view</Label>
            <h2 className="pk-h2 rv" style={d(1)}>Same engine. A live quote. Right now.</h2>
            <p className="pk-lede rv" style={d(2)}>A {usd0(LIVE.size_usd)} NVDAx buy, quoted by Jupiter when this slide appeared and judged against the latest stored fair price. Whatever it says, it says it with the gap.</p>
            <p className="pk-note rv" style={d(3)}>Nothing here is signed. Measured: live verdict p50 {Math.round(LIVE_HTTP?.p50_ms)} ms, p95 {Math.round(LIVE_HTTP?.p95_ms)} ms over {LIVE_HTTP?.n} calls (docs/BENCH.md).</p>
          </div>
          <div className="slip rv" style={d(2)}>
            <div className="slip-row"><h3>Intent · NVDAx · buy {usd0(LIVE.size_usd)} · live</h3></div>
            <LiveQuote req={LIVE} label={`NVDAx ${usd0(LIVE.size_usd)}`}>
              <p className="mono muted">This slide calls <span className="ink">POST /api/guard</span> when it is shown (JavaScript). Without it: open the live Guard at <Link href="/">composite.edycu.dev</Link>, pick any stock and size.</p>
            </LiveQuote>
          </div>
        </div>
      ),
    },
    {
      key: 'coingecko', label: 'CoinGecko is the engine', node: (
        <div className="pk-wrap">
          <Label n={8}>How CoinGecko API is used</Label>
          <h2 className="pk-h2 rv" style={d(1)}>CoinGecko is the engine, not a badge.</h2>
          {integ && (
            <div className="pk-figs pk-figs-3 rv" style={d(2)}>
              <div><span>CoinGecko calls recorded</span><b className="display"><CountUp value={integ.totals.calls} fmt="int" /></b><span>since {integ.totals.since ? utc(integ.totals.since) : '–'} · each logged with endpoint, status, latency</span></div>
              <div><span>non-200 answers among them</span><b className="display"><CountUp value={integ.totals.non200} fmt="int" /></b><span>counted in the same log (/api/integrations)</span></div>
              <div><span>endpoints behind the latest minute</span><b className="display">{fed.length}</b><span>{integ.fed_snapshot ? `NVDAx snapshot ${utc(integ.fed_snapshot.minute)}` : '–'}</span></div>
            </div>
          )}
          <div className="pk-cg-grid rv" style={d(3)}>
            <ul className="pk-ledger mono pk-endpoints">
              <li><span>/rwas/{'{id}'}/tickers</span><b>every fresh ticker → the fair price</b></li>
              <li><span>/derivatives?rwa_ids=</span><b>perp indices, capped at a third</b></li>
              <li><span>/rwas/markets</span><b>CoinGecko’s aggregate, beside ours</b></li>
              <li><span>/onchain/networks/solana/tokens/{'{mint}'}/trades</span><b>every Solana buy → the Tape</b></li>
              <li><span>/rwas/{'{id}'}?tokens=true · …/pools</span><b>stock → Solana mint; liquidity gate</b></li>
              <li><span>/simple/price · /key</span><b>USDC/USD on every tick; credit guard</b></li>
            </ul>
            <div className="pk-note">
              <p>Only the collector holds the key. This app reads what it stored — <span className="mono">/api/health</span> reports <span className="mono">coingecko_key_on_app: {String(health?.env?.coingecko_key_on_app ?? '–')}</span>.</p>
              <p>Two feed findings changed the maths: the Token-2022 scaled-UI multiplier, and USDC valued at $1.0036 against CoinGecko’s own 0.9997 (<a href={`${REPO}/blob/main/docs/DX-REPORT.md`} target="_blank" rel="noreferrer">DX report</a>).</p>
              <p><a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a> — on every page.</p>
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'solana', label: 'Solana enforces it', node: (
        <div className="pk-wrap pk-two">
          <div>
            <Label n={9}>How Solana is used</Label>
            <h2 className="pk-h2 rv" style={d(1)}>The chain enforces the line, and keeps the receipt.</h2>
            <ul className="pk-touch rv" style={d(2)}>
              <li><b>Jupiter</b> quote and swap instructions, judged before signing</li>
              <li><b>Token-2022</b> scaled-UI multiplier read from the mint</li>
              <li><b>Memo</b>: snapshot hash + decision, same transaction</li>
              <li><b>getTransaction</b> → /verify: 17 checks for a fill, 13 for a refusal</li>
              <li><b>simulateTransaction</b> before a human signs; no signing key on any server</li>
            </ul>
          </div>
          <div className="slip pk-anatomy rv" style={d(2)}>
            <div className="slip-row"><h3>Inside T1 · {short(T1.signature, 8, 5)}</h3><span className="stamp filled pk-mini">FILLED</span></div>
            <ol className="pk-ix mono">
              <li><span>Jupiter swap · route {(T1.quote.route as string[]).join(' → ')}</span><b>min-out {Number(T1.decision_inputs.min_out).toLocaleString('en-US')} raw = the line</b></li>
              <li><span>Memo</span><b className="hash">{T1.memo_onchain.replace(T1.snapshot_sha256, short(T1.snapshot_sha256, 8, 6)).replace(stockById(T1.stock)!.mint, short(stockById(T1.stock)!.mint, 4, 3))}</b></li>
            </ol>
            <div className="pk-bytes" role="img" aria-label={`${T1.bytes} of 1,232 bytes`}>
              <svg viewBox="0 0 1232 30" preserveAspectRatio="none" aria-hidden>{Array.from({ length: Math.ceil(T1.bytes / 16) }, (_, i) => <rect key={i} x={i * 16} y={0} width={Math.min(12, T1.bytes - i * 16)} height={30} />)}</svg>
              <span className="mono">{T1.bytes} of 1,232 bytes</span>
            </div>
            <p className="mono pk-small">chain delivered {Number(T1.fill.stock_received_raw).toLocaleString('en-US')} raw ≥ min-out {Number(T1.decision_inputs.min_out).toLocaleString('en-US')} ✓ · finalized · err null</p>
          </div>
        </div>
      ),
    },
    {
      key: 'lens', label: 'Numbers right, risk handled', node: (
        <div className="pk-wrap">
          <Label n={10}>The track’s own question</Label>
          <h2 className="pk-h2 rv" style={d(1)}>Are the numbers right? Is the risk handled?</h2>
          <div className="pk-figs pk-figs-4 rv" style={d(2)}>
            <div><span>snapshot hashes re-derived offline</span><b className="display"><CountUp value={16} fmt="int" />/16</b><span>network denied · T1 17/17 · T2 13/13</span></div>
            <div><span>random fills, property-tested</span><b className="display"><CountUp value={1000} fmt="int" /></b><span>the locked min-out never allows a price past the line</span></div>
            <div><span>calibration minutes, then frozen</span><b className="display"><CountUp value={240} fmt="int" />/240</b><span>params frozen before any result was reported</span></div>
            <div><span>live verdict, p50</span><b className="display"><CountUp value={Math.round(LIVE_HTTP?.p50_ms ?? 0)} fmt="int" /> ms</b><span>p95 {Math.round(LIVE_HTTP?.p95_ms ?? 0)} ms · {LIVE_HTTP?.n} calls</span></div>
          </div>
          {acc && (
            <div className="pk-acc rv" style={d(3)}>
              <p className="pk-cap">Leave one venue out, predict its next-minute price: median error in bps, ours vs CoinGecko’s aggregate, out-of-sample.</p>
              {STOCKS.map((s) => { const a = acc[s.id]?.predict_next_minute; if (!a) return null; const mx = Math.max(a.ours_err_p50_bps, a.cg_err_p50_bps, 1); return (
                <div key={s.id} className="pk-acc-row mono">
                  <span className="t">{s.ticker}</span>
                  <span className="bars"><i className="ours" style={{ width: `${(a.ours_err_p50_bps / mx) * 100}%` }}><em>ours {fx(a.ours_err_p50_bps, 2)}</em></i><i className="cg" style={{ width: `${(a.cg_err_p50_bps / mx) * 100}%` }}><em>CoinGecko {fx(a.cg_err_p50_bps, 2)}</em></i></span>
                  <span className="r">ours closer in {fx(a.ours_better_pct, 1)} % of {a.pairs.toLocaleString('en-US')}</span>
                </div>); })}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'honest', label: 'Honest limits', cls: 'pk-sheet', node: (
        <div className="pk-wrap">
          <Label n={11}>Honest by design · quoted from the README</Label>
          <h2 className="pk-h2 rv" style={d(1)}>What it can’t see, in its own words.</h2>
          <div className="pk-quotes">
            <blockquote className="q1 rv" style={d(2)}><p>Overnight, the reference is made of 24/7 venues only, not NYSE. If all of them drift together, Composite cannot see it.</p><cite>README · Honest limits, 1</cite></blockquote>
            <blockquote className="q2 rv" style={d(3)}><p>No outside users yet: the usage evidence is the two signed transactions and the recorded data, not adoption.</p><cite>README · Honest limits, 7</cite></blockquote>
            <blockquote className="q3 rv" style={d(4)}><p>The recorder runs on a home Mac and stopped for 19.7 h on Sunday 2026-12-13, a system restart being the suspected cause.</p><cite>README · Honest limits, 8 · docs/RECORDER-GAP.md</cite></blockquote>
            <blockquote className="q4 rv" style={d(5)}><p>Both mainnet transactions above were signed by a human with scripts/prepare_receipts.ts --send (a local keypair, in a terminal), not through the web wallet button.</p><cite>README · How Solana is used, honest gap</cite></blockquote>
          </div>
        </div>
      ),
    },
    {
      key: 'next', label: 'Next — and try it', cls: 'pk-close', node: (
        <>
          <div className="pk-wrap pk-two">
            <div>
              <Label n={12}>Next</Label>
              <h2 className="pk-h2 rv" style={d(1)}>Next: the whole weekend, and a signature in the browser.</h2>
              <ul className="pk-touch rv" style={d(2)}>
                <li>Re-run the Tape over the full weekend window, after the Monday NYSE open, and refresh every figure.</li>
                <li>A first human signature through the in-app wallet button (built and simulated, not yet exercised).</li>
                <li>Cut by the plan, not built: the hold-and-re-evaluate loop, and stocks beyond the four.</li>
              </ul>
            </div>
            <div className="slip pk-qr rv" style={d(2)}>
              <svg viewBox={`-2 -2 ${QR.size + 4} ${QR.size + 4}`} role="img" aria-label="QR code: composite.edycu.dev" shapeRendering="crispEdges"><rect x={-2} y={-2} width={QR.size + 4} height={QR.size + 4} className="qr-bg" /><path d={QR.path} className="qr-fg" /></svg>
              <div>
                <p className="pk-qr-url display">composite.edycu.dev</p>
                <ul className="pk-links mono">
                  <li><Link href="/">/ · the Guard</Link></li>
                  <li><Link href="/tape">/tape · what buyers paid</Link></li>
                  <li><Link href={`/verify/${T1.signature}`}>/verify · re-check T1</Link></li>
                  <li><Link href="/judge">/judge · the 60-second path</Link></li>
                  <li><a href={REPO} target="_blank" rel="noreferrer">github.com/edycutjong/composite ↗</a></li>
                </ul>
              </div>
            </div>
          </div>
          <Marquee lines={mqLines.slice().reverse()} stock={tapeStock} />
        </>
      ),
    },
  ];
  return <Deck slides={slides} />;
}
