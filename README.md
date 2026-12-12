# Solana Token Due-Diligence Agent

Paste a Solana token address (or ticker). The agent gathers live market and
onchain data from the CoinGecko API and writes a **sourced due-diligence
memo**: every figure links to the exact API response behind it, risk flags
explain themselves, and anything the data cannot support is shown as
"data unavailable" instead of being guessed.

Built for the **CoinGecko API × Superteam "Long Tail" hackathon** (AI Agents
track). Built from 12 December 2026, during the hackathon build window.

![Landing — paste a Solana token, get a sourced due-diligence memo](docs/screenshots/landing.png)

![Memo — verdict, our labeled risk score, and per-figure source chips](docs/screenshots/memo.png)

![Risk flags and data sections](docs/screenshots/memo-flags.png)

![Watchlist — scheduled re-checks with change alerts](docs/screenshots/watchlist.png)

_Screenshots above were captured against live CoinGecko data (12 Dec 2026):
BONK memo with a wallet-exposure overlay, JUP risk flags, and a live
watchlist. The full live-verification record is in `BUILD-LOG.md`._

## What it does

1. **Analyze** — enter a Solana token address or ticker, optionally add your
   wallet address.
2. **Memo** — get a structured due-diligence memo: token facts, liquidity &
   pools (with a price chart), holder concentration, market context with
   same-category comparables, and risk flags (live mint/freeze authority,
   thin liquidity, young pools, wash-trading heuristics, sharp moves).
3. **Wallet exposure overlay** — see how much of your wallet is exposed to
   this token and its category before you ape in.
4. **Watchlist** — save tokens; the agent re-checks them on a schedule and
   alerts you in the UI when price, liquidity, holders, or risk flags change.
5. **Shareable memos** — every memo gets a stable URL and a JSON API
   (`/api/memo/:id`), with a raw-response viewer so anyone can audit every
   number back to its source.

### Grounding discipline

Fabricated figures are the failure mode of AI research tools, so this agent
is built to make them structurally impossible:

- Every figure carries a `SourceRef`: endpoint, request URL (key travels in
  a header, never in URLs), fetch timestamp, and the raw response.
- If an endpoint fails or a plan doesn't cover it, the memo prints
  **"data unavailable"** with the reason — never an invented number.
- The composite risk score is **our own computation from CoinGecko data** and
  is labeled as such everywhere it appears. It is never presented as a
  CoinGecko field. (GT Score *is* a CoinGecko field and is labeled that way.)
- Unit tests enforce this: `npm test` verifies that every figure in a memo
  exists in the source bundle and that an empty bundle produces no invented
  numbers.

## Setup

Requirements: Node.js ≥ 20. No other services; runtime dependencies: none
(Node built-ins only). TypeScript is a dev dependency for building.

```bash
git clone <this-repo>
cd long-tail-dd-agent
npm install
cp .env.example .env
# edit .env and set COINGECKO_API_KEY=<your key>
npm start
# open http://localhost:4173
```

Get a CoinGecko API key at https://www.coingecko.com/en/api/pricing
(hackathon builders: claim complimentary Analyst access from the Long Tail
listing). A free Demo key covers the core onchain endpoints; Analyst or
higher unlocks top-holder detail and wallet balances/PnL for the exposure
overlay. Without a key the app runs in clearly-labeled fixture mode using
recorded sample responses, so the full flow can be evaluated offline.

Run the tests:

```bash
npm test
```

## How CoinGecko API is used

All data comes from the CoinGecko API (Pro base
`https://pro-api.coingecko.com/api/v3`, key in the `x-cg-pro-api-key`
header, server-side only). Responses are cached in-memory for 60s so demos
never wait on rate limits.

| Endpoint | What it drives in the product |
|---|---|
| `GET /search` | Ticker → Solana token address resolution |
| `GET /onchain/simple/networks/solana/token_price/{address}` | Headline price + 24h change |
| `GET /onchain/networks/solana/tokens/{address}/info` | Name/symbol, GT Score, mint & freeze authority status, holder count |
| `GET /onchain/networks/solana/tokens/{address}?include=top_pools` | FDV, market cap, total reserve, 24h volume, top pools (DEX, reserve, pool age, tx counts) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Price/liquidity history chart in the memo |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` (Analyst+) | Holder concentration analysis |
| `GET /coins/categories`, `GET /coins/markets` | Same-category comparables for market context |
| `GET /onchain/wallets/{address}/balances?networks=solana` (Analyst+) | Wallet-exposure overlay |
| `GET /onchain/wallets/{address}/pnl` (Analyst+) | Wallet PnL context when available |

Every screen that shows this data carries **"Data by Coingecko API"**
attribution, and each figure links to its endpoint response in the memo's
raw-response viewer.

## How Solana is used

- All token, pool, holder, and wallet data is **Solana onchain data**
  (network id `solana`): SPL token mint/freeze authorities, DEX pools
  (Raydium/Orca/Meteora and others as returned by the API), holder
  distribution, and wallet balances.
- The wallet-exposure overlay reads real Solana wallet state: paste any
  Solana wallet and the agent computes its current exposure to the analyzed
  token and category.
- Watchlist re-checks monitor Solana pool liquidity and holder changes over
  time and alert on movement.
- Address handling is Solana-native: base58 validation and ticker→mint
  resolution against Solana platform addresses.

## Architecture

```
src/
  types.ts      Shared contract — Sourced<T> grounding types, bundle, memo, watch shapes
  config.ts     Env loading (.env), ports, fixture-mode switch
  coingecko.ts  CoinGecko client: caching, per-block graceful degradation, fixture fallback
  risk.ts       Risk flags + our labeled composite score
  memo.ts       Memo engine: sections, figures, verdict — prints only bundle values
  store.ts      JSON persistence for memos + watchlist (data/)
  watch.ts      Scheduled re-checks + change alerts
  render.ts     Server-side HTML (escaped, mobile-readable, offline-safe)
  server.ts     node:http server, routes, JSON API
fixtures/       Recorded sample responses for keyless demo mode (labeled in UI)
test/           Grounding + risk-logic unit tests (node:test)
```

## Demo

- Live demo: https://long-tail-dd-agent-production.up.railway.app
  (hosted on Railway's free trial; first load after idle may take a few
  seconds while the service wakes)
- Demo video (2:14): https://x.com/van_2612/status/2131573402498744644

## Team

Solo entry by Van Teddy ([@van_2612](https://x.com/van_2612) on X),
Superteam Earn profile `van_teddy`. Built with AI coding tools, as the
hackathon encourages.
