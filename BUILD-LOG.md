# Build Log — Solana Token Due-Diligence Agent

Hackathon: CoinGecko API × Superteam "Long Tail" (AI Agents track).
Submission deadline: Wed 16 Dec 2026 08:59 WIT. Build window: 1–15 Dec 2026.
This project was built from 12 Dec 2026.

## 2026-12-12 (Day 1)

- 00:44 WIT — Van approved the plan ("SETUJU, gas rencana itu bro").
- Scaffold: TypeScript ESM, zero runtime dependencies (node:http, built-in fetch,
  node:test). Type contract in `src/types.ts` enforces the grounding rule:
  every figure is a `Sourced<T>`; `value: null` renders as explicit
  "data unavailable", never an invented number.
- API reality check: CoinGecko onchain endpoints return 401 without a key even
  on the public base; basic endpoints (search, markets, categories) work
  keyless. Fixture strategy: real recorded responses where keyless access
  allows; official-docs schema samples (clearly labeled) for onchain
  endpoints until Van's Analyst key arrives (form deadline 13 Dec 08:59 WIT).
- Parallel build streams: (1) data layer + fixtures, (2) memo engine + risk
  flags + store + watcher, (3) server + UI.
- Grounding tests written against the type contract (memo may only contain
  values present in the bundle; unavailable data stays unavailable).

## Remaining after Day 1

- [x] Analyst API key from Van's form submission → live-data verification pass (done 12 Dec, see below)
- [ ] Hosted demo deploy (screenshots re-shot with live data 12 Dec)
- [ ] Demo video ≤ 3 min (script + recording)
- [ ] GitHub repo creation (Van's account) + push
- [ ] Superteam submission (Van's taps): live demo link, repo, video
- [ ] Agentic Engineering grant application (product doubles as deliverable)

## 2026-12-12 — Live-data verification pass

- Analyst key arrived and was saved to `.env` (0600, gitignored; never
  printed or committed). Server booted in live mode (`/healthz` → live).
- Full analyze flow run over HTTP for three real Solana tokens — BONK
  (by mint address, with a live top-holder wallet for the exposure
  overlay), JUP and WIF (by ticker). Ticker resolution verified live
  (BONK/JUP/WIF → correct mints via `/search` + platform address).
- Every data block returned live data for all three tokens: token_price
  (+24h change), token info (GT Score, mint/freeze authority "no" →
  not live, holder count), token market with top pools (DEX, reserve,
  tx counts, pool age), pool OHLCV (72 hourly points), top holders
  (10 entries, percentages parsed from strings), category comparables
  (BONK/WIF → Meme, JUP → Decentralized Exchange), wallet balances
  (overlay positive path: token value, amount, wallet total, our
  labeled exposure %, same-category holdings matched).
- Wallet PnL endpoint is live (HTTP 200, totals present) but
  `token_stats` was empty for every wallet probed (custody/pool/demo
  wallets have no DEX PnL history). The overlay shows PnL as
  "data unavailable" with the reason — no invented figures. Parser
  field names match the live envelope and the official-docs entry shape.
- Two live-shape fixes in `src/render.ts`:
  1. The live `top_holders` response carries no holder count (count
     lives in token info `holders.count`). The holders section now
     falls back to the token-info count, labeled "(from token info)",
     instead of printing "data unavailable" beside a count the memo
     already shows. Regression tests added (`test/live-shape.test.ts`).
  2. Live token descriptions run to thousands of characters and buried
     the verdict below the fold. The summary now shows a word-boundary
     excerpt; the full text remains verbatim in the raw-response
     viewer and JSON API.
- Tests: 11/11 pass (9 original + 2 live-shape). Clean-clone judge run
  re-verified keyless: install → build → tests → fixture-mode analyze.
- All four README screenshots re-shot against live data (LIVE DATA
  badge, real figures, real warning flag on the JUP memo).
- Secret scan: `.env` gitignored; no key material in any tracked file
  (scan for the key value and common key patterns across the tree).

## 2026-12-12 — Integration (Day 1 complete)

- All three build streams integrated: data layer (32 fixtures: 12 live-recorded
  keyless responses + 20 official-docs schema samples for key-gated onchain
  endpoints, all labeled), memo/risk/store/watcher, server/UI.
- `npm run build` clean; `npm test` 9/9 pass (grounding + risk logic).
- End-to-end smoke (fixture mode): landing → analyze BONK+wallet → memo with
  verdict "Elevated risk — 1 critical flag (wallet overexposure)", our risk
  score 75/100, 130 raw-response anchors, JSON API, watchlist add/check.
- Live-mode plumbing verified with a dummy key: every block degrades to
  "data unavailable" with HTTP 401 notes; key never appears in URLs. Real
  live data awaits Van's Analyst key (form deadline 13 Dec 08:59 WIT).
- Judge-run test from a clean clone: install → tests 9/9 → server →
  analyze flow works.
- Screenshots captured (docs/screenshots/): landing, memo, memo-flags,
  watchlist. Demo server: `npm start` → http://localhost:4173.
- Deploy prep: render.yaml + Dockerfile added (host choice is Van's).
- Known trade-off: memo pages inline raw JSON (~690 KB for BONK) — complete
  auditability over page weight; fine at demo scale.
