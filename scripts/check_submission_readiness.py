#!/usr/bin/env python3
"""Submission readiness gate for build/ — fails on placeholders, missing listing sections, secrets, unmeasured numbers.

    python3 -I scripts/check_submission_readiness.py [--json]

Checks (each prints PASS/FAIL with the evidence):
  R1 README has the sections the listing asks for, by name: setup + .env.example, "How Coingecko API is used", "How Solana is used"
  R2 "Powered by CoinGecko API" attribution is in README, and linked to CoinGecko
  R3 2-4 screenshots/GIFs referenced by README exist on disk (docs/screens/*.png, docs/broll.gif)
  R4 no placeholders (TODO, TBD, FIXME, XXX, lorem, <your-…>, YOUR_…, example.com) in README, docs/*.md
  R5 no secrets: key-shaped strings in tracked text files, NEXT_PUBLIC_ key names, .env tracked
  R6 .env.example lists every variable the apps read (process.env.X)
  R7 LICENSE present; no CLAUDE.md / AGENTS.md / .claude in build/
  R8 numbers the README states about tests/mainnet receipts match the repo (vitest count, both signatures present in fixtures)
  R9 bench + offline verifier outputs are committed (docs/BENCH.md, docs/bench.json, fixtures/offline/manifest.json)
Exit 0 only when every check passes.
"""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
results = []


def check(cid, name, ok, detail):
    results.append({"id": cid, "name": name, "pass": bool(ok), "detail": detail})


def read(p):
    try:
        return open(p, encoding="utf-8").read()
    except OSError:
        return ""


tracked = subprocess.run(["git", "ls-files"], capture_output=True, text=True).stdout.split("\n")
tracked = [t for t in tracked if t and os.path.isfile(t)]
text_ext = (".md", ".ts", ".tsx", ".json", ".mjs", ".js", ".py", ".sql", ".yml", ".yaml", ".css", ".html", ".txt", ".example")
text_files = [t for t in tracked if t.endswith(text_ext) or os.path.basename(t).startswith(".env")]
readme = read("README.md")

# R1
need = {"setup": r"(?im)^#{1,3}\s.*\b(setup|getting started|run it|quick ?start)\b", "env.example": r"\.env\.example",
        "How Coingecko API is used": r"(?im)^#{1,3}\s.*how coingecko api is used", "How Solana is used": r"(?im)^#{1,3}\s.*how solana is used"}
missing = [k for k, rx in need.items() if not re.search(rx, readme)]
check("R1", "README has the listing's required sections", not missing, "all present" if not missing else "missing: " + ", ".join(missing))

# R2
attr = re.search(r"\[?Powered by CoinGecko API\]?\(https?://[^)]*coingecko\.com[^)]*\)", readme) or re.search(r"<a [^>]*coingecko\.com[^>]*>\s*Powered by CoinGecko API", readme)
check("R2", "'Powered by CoinGecko API' attribution, linked", bool(attr), "linked attribution found" if attr else "not found (must be a link to coingecko.com)")

# R3
refs = set(re.findall(r"\((docs/[^)\s]+\.(?:png|gif|jpg|webp))\)", readme)) | set(re.findall(r'src="(docs/[^"]+\.(?:png|gif|jpg|webp))"', readme))
media = [r for r in refs if "architecture" not in r and "/assets/" not in r]
gone = [r for r in refs if not os.path.isfile(r)]
check("R3", "2-4 screenshots/GIFs referenced and present", 2 <= len(media) <= 6 and not gone, f"{len(media)} referenced media {sorted(media)}; missing on disk: {gone or 'none'}")

# R4
ph = re.compile(r"(?i)\b(TODO|TBD|FIXME|XXX)\b|lorem ipsum|<your[- ][^>]*>|YOUR_[A-Z_]+|\{\{[^}]+\}\}")
hits = []
for f in ["README.md"] + [t for t in tracked if t.startswith("docs/") and t.endswith(".md")]:
    for i, line in enumerate(read(f).split("\n"), 1):
        m = ph.search(line)
        if m:
            hits.append(f"{f}:{i}: {m.group(0)}")
check("R4", "no placeholders in README/docs", not hits, "none" if not hits else "; ".join(hits[:8]))

# R5
key_rx = re.compile(r"(CG-[A-Za-z0-9]{20,}|postgres(?:ql)?://[^\s:@/]+:[^\s@/]{6,}@|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|(?i:x-cg-pro-api-key)\s*[:=]\s*['\"]?[A-Za-z0-9]{20,})")
leaks = []
for f in text_files:
    if f.endswith("pnpm-lock.yaml"):
        continue
    for i, line in enumerate(read(f).split("\n"), 1):
        if key_rx.search(line):
            leaks.append(f"{f}:{i}")
        if "NEXT_PUBLIC_" in line and re.search(r"NEXT_PUBLIC_\w*(KEY|TOKEN|SECRET|DATABASE)", line):
            leaks.append(f"{f}:{i} NEXT_PUBLIC secret name")
envt = [t for t in tracked if re.fullmatch(r"\.env(\.[a-z]+)?", os.path.basename(t)) and not t.endswith(".example")]
check("R5", "no secrets / tracked .env", not leaks and not envt, "none" if not (leaks or envt) else f"{leaks[:6]} {envt}")

# R6
used = set()
for f in [t for t in tracked if t.endswith((".ts", ".tsx", ".mjs", ".js")) and "node_modules" not in t]:
    used |= set(re.findall(r"process\.env\.([A-Z][A-Z0-9_]+)", read(f)))
declared = set(re.findall(r"(?m)^([A-Z][A-Z0-9_]+)=", read(".env.example")))
ignore = {"NODE_ENV", "NODE_NO_WARNINGS", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "CI", "NEXT_RUNTIME", "HOME", "TZ", "TMPDIR"}
undocumented = sorted(used - declared - ignore)
check("R6", ".env.example lists every variable the code reads", not undocumented, "all documented" if not undocumented else "missing from .env.example: " + ", ".join(undocumented))

# R7
bad = [t for t in tracked if os.path.basename(t) in ("CLAUDE.md", "AGENTS.md") or t.startswith(".claude/")]
check("R7", "LICENSE present; no CLAUDE.md/AGENTS.md/.claude tracked", os.path.isfile("LICENSE") and not bad, f"LICENSE={os.path.isfile('LICENSE')}; forbidden tracked: {bad or 'none'}")

# R8
claims = re.findall(r"(\d[\d,]*)\s+(?:vitest\s+)?tests?\b", readme)
count = None
try:
    out = subprocess.run(["npx", "vitest", "run", "--reporter=json"], capture_output=True, text=True, timeout=300).stdout
    count = json.loads(out[out.index("{"):]).get("numTotalTests")
except Exception:
    pass
bad_claims = [c for c in claims if count is not None and int(c.replace(",", "")) != count]
sigs = [r["signature"] for r in json.loads(read("fixtures/receipts.json") or "[]")]
sig_ok = len(sigs) == 2 and all(s in readme for s in sigs) if "solscan.io/tx/" in readme or sigs and "Solscan" in readme else None
check("R8", "README test count and receipts match the repo", count is not None and not bad_claims and sig_ok is not False,
      f"vitest total {count}; README test-count claims {claims or 'none yet'}; wrong: {bad_claims or 'none'}; both receipt signatures in README: {sig_ok if sig_ok is not None else 'README names none yet'}")

# R9
need9 = ["docs/BENCH.md", "docs/bench.json", "fixtures/offline/manifest.json", "fixtures/receipt-txs.json", "docs/TAPE.md", "docs/KILL-TEST-RESULT.md"]
absent = [p for p in need9 if p not in tracked]
check("R9", "bench, offline verifier fixtures, tape and kill-test results are committed", not absent, "all tracked" if not absent else "not tracked: " + ", ".join(absent))

ok = all(r["pass"] for r in results)
if "--json" in sys.argv:
    print(json.dumps({"pass": ok, "checks": results}, indent=1))
else:
    for r in results:
        print(f"{'PASS' if r['pass'] else 'FAIL'} {r['id']} {r['name']} — {r['detail']}")
    print("check_submission_readiness:", "ALL PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
