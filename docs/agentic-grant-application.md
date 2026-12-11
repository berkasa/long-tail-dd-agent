# Agentic Engineering Grant — Application Draft (200 USDG)

Grant: https://superteam.fun/earn/grants/agentic-engineering/
Gate checks first: (1) Van taps Apply Now — form must actually open
(API flag says paused); (2) KYC on Earn before tranche 1; (3) tranche 2
needs live product URL + GitHub repo + AI-coding subscription receipts
totaling $200.

Application mechanic (per listing): run the prompt
"help me apply for the agentic engineering grant by Superteam" in a
solana.new Claude/Codex session, upload the response files to a Drive link,
paste the link in the Earn application. The draft below is the content that
session should produce; Muse prepares the files, Van uploads + submits.

---

## Project title
Solana Token Due-Diligence Agent — sourced risk memos for any Solana token

## One-line description
Paste a Solana token address or ticker; an AI agent gathers CoinGecko
onchain + market data and writes a due-diligence memo where every figure
links to the API response behind it, with a wallet-exposure overlay and a
watchlist that re-checks tokens on a schedule.

## Problem
Solana retail traders decide on new tokens in minutes, from group-chat hype.
The data needed to decide well — mint/freeze authority status, real pool
liquidity and age, holder concentration, category context — exists but is
scattered across explorers and dashboards, and AI research tools routinely
hallucinate numbers. Traders need a fast, honest, auditable answer.

## How agentic engineering is used
The product is built end-to-end with AI coding agents: architecture, data
layer, memo engine, risk logic, UI, tests, and docs are agent-written and
human-reviewed. The product itself is an agent: it plans its data gathering
across CoinGecko endpoints, grounds every claim in a fetched response,
flags risks with explanations, monitors watchlisted tokens autonomously,
and alerts on change. Grant funds one month of top-tier AI coding
subscription to keep this build/test/ship loop running at full speed.

## What is built so far
- Working web app (TypeScript, zero runtime deps): token resolution,
  CoinGecko data layer with per-block graceful degradation, memo engine
  with per-figure source links + raw-response viewer, risk-flag system
  (authorities, liquidity, concentration, pool age, wash-trading
  heuristics), wallet-exposure overlay, watchlist with scheduled re-checks
  and change alerts, shareable memo pages + JSON API.
- Grounding test suite proving the memo cannot print values absent from
  API responses.
- Entered in the CoinGecko × Superteam Long Tail hackathon (AI Agents
  track) as the shipped product.

## Roadmap / milestones
1. Week 1: live-data hardening with Analyst endpoints (holders, wallet
   PnL), hosted public demo, hackathon submission.
2. Week 2: Telegram bot front-end (memo + alerts in chat), watchlist
   alert delivery.
3. Week 3: memo quality pass — category-relative risk context, pool-age
   survival stats, exportable memo cards for X.
4. Week 4: public launch post, user feedback loop, Webacy/DD.xyz risk-API
   integration evaluation.

## Deadline
MVP live for hackathon submission by 15 Dec 2026; grant milestones above
complete within one month of tranche 1.

## Wallet / contact
- Solana payout wallet: _Van to choose at KYC/payment step (never auto-filled)_
- Telegram: van_teddy
- X: @van_2612
- Superteam Earn: van_teddy
