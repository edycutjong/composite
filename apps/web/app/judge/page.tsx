import type { Metadata } from 'next';
import Link from 'next/link';
import receiptsJson from '../../../../fixtures/receipts.json';
import heroJson from '../../../../fixtures/hero-refusal.json';
import { fx, usd, usd0, utc } from '@/components/format';
import { PremiumRuler } from '@/components/PremiumRuler';
import { CheckCells, CopyCmd, ThreeChecks, type GuardReq } from '@/components/Proof';
import { statusTally } from '@/lib/deck';
import { loadHealth, loadIntegrations, loadSnapshot, loadTape } from '@/lib/server/evidence';
import { CG_ATTR } from '@/lib/stocks';
import './judge.css';

export const metadata: Metadata = {
  title: 'Judge’s guide — Composite',
  description: 'The 60-second path through Composite, each judging criterion of the Long Tail listing mapped to evidence you can click, and how to verify every claim yourself.',
};
export const dynamic = 'force-dynamic';

const REPO = 'https://github.com/edycutjong/composite';
const BLOB = `${REPO}/blob/main`;
const R = receiptsJson as any[];
const T1 = R.find((r) => r.kind === 'T1')!;
const T2 = R.find((r) => r.kind === 'T2')!;
const H = heroJson as any;
const HR = H.result;
const REPLAY: GuardReq = { stock: H.stock, size_usd: H.size_usd, mode: 'replay', at: H.snapshot.ts_minute };

// the 17 checks of packages/guard/src/verify.ts, grouped by what they read
const STAGES = [
  { n: 5, name: 'the chain', what: 'transaction succeeded · memo well-formed · memo = the receipt’s · verdict fits the receipt · signed by the receipt wallet' },
  { n: 2, name: 'the snapshot', what: 'the memo’s hash is stored · the raw CoinGecko pages re-derive that hash with the frozen engine' },
  { n: 7, name: 'the decision', what: 'decision16 · u, move and usual cost · the line · the premium · the verdict · min-out inside the line' },
  { n: 3, name: 'the fill', what: 'the swap instruction carries the judged quote and min-out · spent exactly the judged USDC · received at least min-out' },
];

type Kind = 'live' | 'repo' | 'chain' | 'limit';
function Ev({ k, href, children, ext }: { k: Kind; href: string; children: React.ReactNode; ext?: boolean }) {
  const tag = { live: 'LIVE', repo: 'REPO', chain: 'CHAIN', limit: 'LIMIT' }[k];
  const inner = <><span className={`jg-tag ${k}`}>{tag}</span><span className="jg-ev-t">{children}</span></>;
  return <li>{ext || href.startsWith('http') ? <a href={href} target="_blank" rel="noreferrer">{inner}</a> : <Link href={href}>{inner}</Link>}</li>;
}

export default async function Page() {
  const [health, tape, snap, integ] = await Promise.all([loadHealth(), loadTape(60), loadSnapshot('nvidia'), loadIntegrations('nvidia')]);
  const B = tape?.report?.body ?? null;
  const T = B?.tape?.total ?? null;
  const persona = B?.persona?.all ?? null;
  const acc = B?.accuracy ? Object.values(B.accuracy as Record<string, any>).map((a) => a?.predict_next_minute?.ours_better_pct).filter((x): x is number => typeof x === 'number') : [];
  const ages = (health?.stocks ?? []).map((s: any) => s.snapshot_age_s).filter((x: any): x is number => x != null);
  const tally = statusTally(snap?.snapshot?.counts);
  const t1v = `/verify/${T1.signature}`;
  const hash: string = T1.snapshot_sha256;
  const last = hash.at(-1)!;
  const flipped = last === '0' ? '1' : '0'; // the same flip as /api/verify?tamper=1

  return (
    <main className="jg">
      <header className="jg-head">
        <p className="eyebrow">For judges · Long Tail × CoinGecko · Trading &amp; Financial Markets</p>
        <h1 className="jg-h1">Three clicks to catch it <span className="jg-stampword">saying no</span>.</h1>
        <p className="lede">Composite prices each tokenized stock from CoinGecko’s cross-venue tickers with every Solana venue left out, and its Solana swap refuses to trade through that price. Below: the shortest path to seeing it, each judging criterion mapped to evidence you can open, and how to check all of it without trusting us.</p>
        <p className="jg-status mono">
          <span className={`livepill ${health?.mode === 'live' ? 'live' : ''}`}><i aria-hidden />{health == null ? 'feed status unavailable' : health.mode === 'live' ? `feed live · snapshots ${ages.length ? Math.max(...ages) : '–'} s old when this page was printed` : 'feed paused · the Guard switches to a labelled replay'}</span>
          <span>· the recorder runs on a home Mac and had a 19.7 h gap on Sun 13 Dec (<a href={`${BLOB}/docs/RECORDER-GAP.md`} target="_blank" rel="noreferrer">gap note</a>)</span>
          <span>· prefer slides? <Link href="/pitch">the pitch deck</Link></span>
        </p>
      </header>

      <section className="jg-sec" aria-labelledby="path">
        <h2 id="path" className="jg-h2">The 60-second path</h2>
        <ol className="jg-path">
          <li className="slip">
            <p className="jg-step mono">Click 1 · about 20 s</p>
            <h3>Watch it refuse</h3>
            <p>Open the Guard and press the first <i>Try it</i> button, <b>Replay MSTRx’s widest recorded gap at $5,000</b>.</p>
            <PremiumRuler premium={HR.premium_bps} u={HR.u_bps} L={HR.L_bps} cap={null} />
            <p className="jg-expect">You should see <span className="stamp refused jg-mini">REFUSED</span> {usd(HR.premium_usd)} above fair on {usd0(H.size_usd)}; gap {fx(HR.gap_bps, 2)} bps = {usd(HR.gap_usd)} beyond the line.</p>
            <Link className="btn solid" href="/">Open the Guard →</Link>
          </li>
          <li className="slip">
            <p className="jg-step mono">Click 2 · about 20 s</p>
            <h3>Re-check a real fill on mainnet</h3>
            <p>Open receipt T1 — a $5 NVDAx swap with its memo, signed by a human on 12 Dec. The page reads it from Solana mainnet and re-derives every check.</p>
            <div className="jg-viz"><CheckCells n={17} tone="ok" className="jg-cells" label="17 checks, all passing" /><span className="mono">17 / 17</span></div>
            <p className="jg-expect">You should see <span className="stamp filled jg-mini">PASS</span> 17 / 17 checks.</p>
            <Link className="btn solid" href={t1v}>Open T1 on /verify →</Link>
          </li>
          <li className="slip">
            <p className="jg-step mono">Click 3 · about 20 s</p>
            <h3>Forge it, watch it fail</h3>
            <p>On the same page press <b>Tamper one hex digit</b>: one digit of the memo’s snapshot hash is flipped in a local copy before checking.</p>
            <p className="jg-flip mono" aria-label={`memo snapshot hash ending ${hash.slice(-8)}; the tamper flips the last digit ${last} to ${flipped}`}><span className="muted">memo hash …</span>{hash.slice(-8, -1)}<s>{last}</s><b>{flipped}</b></p>
            <p className="jg-expect">You should see <span className="stamp refused jg-mini">FAIL</span> — the chain’s memo is unchanged.</p>
            <a className="btn" href={T1.solscan} target="_blank" rel="noreferrer">T1 on Solscan ↗</a>
          </li>
        </ol>
        <ThreeChecks replay={REPLAY} pinned={{ verdict: HR.verdict, gap_bps: HR.gap_bps }} sig={T1.signature} />
      </section>

      <section className="jg-sec" aria-labelledby="crit">
        <h2 id="crit" className="jg-h2">What the listing asks, and where to check it</h2>
        <p className="jg-intro">The five criteria and the track lens are quoted from the public listing. Each points at something you can open — the live app, a file in the repo, or the chain. No self-scores.</p>
        <div className="jg-crits">
          <article className="jg-crit">
            <div><h3>Usefulness</h3><q>a real problem for a specific user. Would someone use it next week?</q></div>
            <ul className="jg-ev">
              <Ev k="live" href="/tape">{T ? <>{T.buys.toLocaleString('en-US')} recorded Solana buys of four xStocks while NYSE was closed, by {persona?.distinct_wallets?.toLocaleString('en-US') ?? '–'} distinct wallets; median buy {usd(persona?.usd_p50)}; the quiet ones paid {usd(T.usd_above_fair)} above fair</> : 'the Tape: what Solana buyers paid while NYSE was closed'}</Ev>
              <Ev k="live" href="/">The Guard: one fair price, one verdict, and the dollar cost of the gap for the size you type</Ev>
              <Ev k="limit" href={`${REPO}#honest-limits-9`}>No outside users yet — the README says so (Honest limits, 7)</Ev>
            </ul>
          </article>
          <article className="jg-crit">
            <div><h3>CoinGecko data at work</h3><q>the data drives the product, and it’s used well.</q></div>
            <ul className="jg-ev">
              <Ev k="live" href="/">On the Guard, “All {tally.total || '…'} constituents”: every CoinGecko ticker behind the NVDAx fair price this minute, {tally.solana} Solana-venue rows struck out with the reason</Ev>
              <Ev k="live" href="/api/integrations">{integ ? <>{integ.totals.calls.toLocaleString('en-US')} CoinGecko calls logged since {utc(integ.totals.since)}, {integ.totals.non200} non-200</> : 'every CoinGecko call the collector made, with status and latency'} — /api/integrations</Ev>
              <Ev k="repo" href={`${REPO}#-how-coingecko-api-is-used`}>README · How Coingecko API is used — each endpoint with the file that calls it</Ev>
              <Ev k="repo" href={`${BLOB}/docs/DX-REPORT.md`}>docs/DX-REPORT.md — two feed findings that changed the maths (scaled-UI multiplier, USDC at $1.0036)</Ev>
            </ul>
          </article>
          <article className="jg-crit">
            <div><h3>Execution</h3><q>it works end to end, and a judge can run it from the README.</q></div>
            <ul className="jg-ev">
              <Ev k="repo" href={`${REPO}#-getting-started`}>README · Getting Started — <span className="mono">pnpm install && pnpm test</span> runs offline, no keys</Ev>
              <Ev k="repo" href={`${REPO}#verify-without-any-keys`}><span className="mono">pnpm tsx scripts/verify_fixtures.ts</span> — 16 frozen snapshots re-derived, T1 + T2 verified, network not needed</Ev>
              <Ev k="live" href="/api/health">/api/health — {health ? `mode ${health.mode}, params ${health.params_version}` : 'the collector and snapshot state'}</Ev>
              <Ev k="repo" href={`${BLOB}/DEMO.md`}>DEMO.md — the step-by-step script for a reviewer</Ev>
            </ul>
          </article>
          <article className="jg-crit">
            <div><h3>Solana integration</h3><q>meaningful use of Solana: onchain data, wallets, payments, programs, Actions or Blinks.</q></div>
            <ul className="jg-ev">
              <Ev k="chain" href={T1.solscan}>T1 · Jupiter swap + Memo in one mainnet transaction; min-out set from the line ({Number(T1.decision_inputs.min_out).toLocaleString('en-US')} raw), {Number(T1.fill.stock_received_raw).toLocaleString('en-US')} raw NVDAx delivered</Ev>
              <Ev k="chain" href={T2.solscan}>T2 · a refusal receipt, memo only: MSTRx $50, premium {fx(T2.decision_inputs.premium_bps, 2)} bps over a {fx(T2.decision_inputs.cap, 0)} bps cap</Ev>
              <Ev k="live" href={t1v}>/verify reads the transaction’s instructions from mainnet: 17 checks for a fill, 13 for a refusal</Ev>
              <Ev k="limit" href={`${REPO}#%EF%B8%8F-how-solana-is-used`}>Honest gap: both were signed in a terminal by a human, not yet through the in-app wallet button</Ev>
            </ul>
          </article>
          <article className="jg-crit">
            <div><h3>Design and demo</h3><q>clear UX and a clear 3-minute story.</q></div>
            <ul className="jg-ev">
              <Ev k="live" href="/pitch">/pitch — the story in 12 slides; three of them call the live API while you watch</Ev>
              <Ev k="repo" href={`${BLOB}/docs/broll.gif`}>docs/broll.gif — the live app looping: a refusal, a mainnet receipt re-checked, a tampered copy failing, FILL ARMED on a live quote</Ev>
              <Ev k="repo" href={`${BLOB}/docs/architecture.png`}>docs/architecture.png — “Anatomy of a refusal”, drawn from the code</Ev>
            </ul>
          </article>
          <article className="jg-crit lens">
            <div><h3>Track lens</h3><q>are the numbers right, and is the risk handled?</q></div>
            <ul className="jg-ev">
              <Ev k="repo" href={`${BLOB}/docs/CALIBRATION.md`}>Parameters frozen after 240 / 240 calibration minutes, before any result was reported</Ev>
              <Ev k="live" href="/tape">{acc.length ? <>Out-of-sample, leave-one-venue-out: our fair price predicts a venue’s next-minute price better than CoinGecko’s aggregate in {fx(Math.min(...acc), 1)}–{fx(Math.max(...acc), 1)} % of pairs, by stock</> : 'Is the fair price right? — the accuracy table on /tape'}</Ev>
              <Ev k="repo" href={`${BLOB}/packages/guard/test/guard.test.ts#L334`}>guard.test.ts:334 — over 1,000 random fills, the locked min-out never allows a price past the line</Ev>
              <Ev k="live" href="/">Refuses when it cannot judge: a quote older than 30 s or a fair price older than 150 s is STALE; disagreeing or thin venues are NO_REFERENCE</Ev>
            </ul>
          </article>
          <article className="jg-crit gate">
            <div><h3>Not considered for prizes</h3><q>Leaked API keys, fabricated results … a Builder Kit recipe with a new skin.</q></div>
            <ul className="jg-ev">
              <Ev k="live" href="/api/health">The deployed app holds no CoinGecko key: <span className="mono">coingecko_key_on_app: {String(health?.env?.coingecko_key_on_app ?? '–')}</span>; only <span className="mono">.env.example</span> is in the repo</Ev>
              <Ev k="repo" href={`${REPO}#-engineering-rigor`}>README · Engineering Rigor — each figure names the script that printed it</Ev>
              <Ev k="repo" href={`${REPO}/commits/main`}>Built in the hackathon: first commit 2026-12-11 20:06 UTC, after the 1 Dec start</Ev>
            </ul>
          </article>
        </div>
      </section>

      <section className="jg-sec jg-ink" aria-labelledby="self">
        <h2 id="self" className="jg-h2">Verify it yourself</h2>
        <p className="jg-intro">What <Link href={t1v}>/verify</Link> re-derives for a fill: the 17 checks of <a href={`${BLOB}/packages/guard/src/verify.ts`} target="_blank" rel="noreferrer">packages/guard/src/verify.ts</a>, by what they read. A refusal has no swap and runs 13.</p>
        <ol className="jg-stages">
          {STAGES.map((st) => (
            <li key={st.name}>
              <div className="jg-stage-top"><b className="display">{st.n}</b><span className="mono">{st.name}</span></div>
              <CheckCells n={st.n} tone="ok" className="jg-cells" label={`${st.n} checks on ${st.name}`} />
              <p>{st.what}</p>
            </li>
          ))}
        </ol>
        <div className="jg-self">
          <div>
            <h3>In the browser</h3>
            <p>Paste any signature into <Link href="/verify">/verify</Link>: it reads the memo from the chain, loads the stored snapshot the memo names, compares the hash re-derived from the raw CoinGecko pages, and re-runs the decision. Both receipts are listed there.</p>
            <ul className="jg-plain mono">
              <li><Link href={t1v}>T1 · FILL · 17 checks</Link></li>
              <li><Link href={`/verify/${T2.signature}`}>T2 · REFUSE:POLICY · 13 checks</Link></li>
            </ul>
          </div>
          <div>
            <h3>From a terminal, no keys</h3>
            <p>The commands from the README, unchanged:</p>
            <CopyCmd cmd="git clone https://github.com/edycutjong/composite && cd composite" />
            <CopyCmd cmd="pnpm install && pnpm test" note="runs offline, no keys" />
            <CopyCmd cmd="pnpm tsx scripts/verify_fixtures.ts" note="16 frozen snapshots re-derived; T1 + T2 verified from bundled transaction data, offline" />
            <CopyCmd cmd="pnpm tsx scripts/verify_receipt.ts" note="the same receipts against live mainnet (needs RPC_URL)" />
          </div>
          <div>
            <h3>The tamper test</h3>
            <p>On a receipt’s /verify page, <b>Tamper one hex digit</b> flips the last digit of the memo’s snapshot hash in a local copy and re-checks it. The same from a shell — expect <span className="mono">&quot;pass&quot;:false</span>:</p>
            <CopyCmd cmd={`curl -s https://composite.edycu.dev/api/verify/${T1.signature}?tamper=1`} />
          </div>
        </div>
      </section>

      <section className="jg-sec jg-sheet" aria-labelledby="limits">
        <h2 id="limits" className="jg-h2">Honest limits</h2>
        <p className="jg-intro">Quoted from the README, which lists nine. <a href={`${REPO}#honest-limits-9`} target="_blank" rel="noreferrer">Read all nine →</a></p>
        <ul className="jg-limits">
          <li><q>Overnight, the reference is made of 24/7 venues only, not NYSE. If all of them drift together, Composite cannot see it.</q><span className="mono">1</span></li>
          <li><q>No outside users yet: the usage evidence is the two signed transactions and the recorded data, not adoption.</q><span className="mono">7</span></li>
          <li><q>The recorder runs on a home Mac and stopped for 19.7 h on Sunday 2026-12-13, a system restart being the suspected cause … the final Tape run will have no data for those hours.</q><span className="mono">8</span></li>
          <li><q>The in-app wallet button (“Sign &amp; swap”, “Publish receipt”) is built and simulated server-side … It has not yet been exercised in the browser by a human signature.</q><span className="mono">gap</span></li>
        </ul>
        {B && !B.window.closed && <p className="cap">The Tape figures above come from the report printed {utc(tape.report.generated_at)} — a snapshot of a window that was still open; the README’s Tape section says when it is re-run.</p>}
      </section>

      <section className="jg-sec" aria-labelledby="faq">
        <h2 id="faq" className="jg-h2">Questions a judge would ask</h2>
        <div className="jg-faq">
          <details><summary>Is the data live?</summary><p>When the collector runs, yes: it calls CoinGecko every minute and the Guard judges a fresh Jupiter quote against the latest stored snapshot. {health?.mode === 'live' ? `Right now /api/health says live, snapshots ${ages.length ? Math.max(...ages) : '–'} s old.` : 'Right now /api/health does not say live.'} If snapshots pass 150 s the live guard refuses as STALE and the Guard switches to a replay labelled “REPLAY · recorded … — not live”.</p></details>
          <details><summary>What is recorded, and what is live?</summary><p>The headline refusal is a recorded minute ({utc(H.snapshot.ts_minute)}), pinned in <span className="mono">fixtures/hero-refusal.json</span> so the README, video and cards cannot drift; replaying it through <span className="mono">/api/guard</span> returns the same verdict. The live mode quotes Jupiter on every call. The Tape is recorded trades replayed against the snapshot of their minute.</p></details>
          <details><summary>Why leave Solana venues out of the price?</summary><p>The guard checks a Solana route against the price everywhere else; a Solana pool must not validate itself. CoinGecko’s own aggregate is printed beside ours on the Guard, so the difference is public.</p></details>
          <details><summary>Does the app hold a CoinGecko key?</summary><p>No. Only the collector calls CoinGecko; the web app reads what it stored, and <Link href="/api/health">/api/health</Link> reports <span className="mono">coingecko_key_on_app: {String(health?.env?.coingecko_key_on_app ?? '–')}</span>.</p></details>
          <details><summary>Were the mainnet transactions signed in the app?</summary><p>No. Both were signed by a human with <span className="mono">scripts/prepare_receipts.ts --send</span> in a terminal. The in-app wallet button is built and simulated server-side — the user’s own wallet would sign — but it has not yet been exercised by a human signature.</p></details>
          <details><summary>What was built during the hackathon?</summary><p>All of it. The first commit is 2026-12-11 20:06 UTC and the raw capture it is calibrated on started at 20:03 UTC the same evening; there is no earlier project underneath.</p></details>
        </div>
        <p className="cap" style={{ marginTop: 28 }}>Figures on this page come from <span className="mono">fixtures/</span> in the repo or from this app’s own API at the moment the page was printed. <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a>.</p>
      </section>
    </main>
  );
}
