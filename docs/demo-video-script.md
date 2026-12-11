# Demo Video Script (≤ 3:00) — Solana Token Due-Diligence Agent

Target: judges see a working agent, grounded answers, Solana integration, and
the differentiators — in under 3 minutes. Record screen + voiceover (or
captions). English narration.

## 0:00–0:20 — The problem
"This is a Solana token someone just shilled in a group chat. Before anyone
puts money in, three questions matter: can the supply be inflated, is the
liquidity real, and who holds the bags? I'm going to ask our agent."
*(Show landing page; paste the token address.)*

## 0:20–1:10 — The memo
- Memo appears. Verdict banner + our risk score (say explicitly: "our score,
  computed from CoinGecko data — labeled, not a CoinGecko field").
- Walk the flags: mint authority still live, liquidity thin, top holders
  concentrated. Click one figure's source chip → raw CoinGecko response
  opens. "Every number in this memo links to the API response behind it.
  If the data isn't there, the memo says 'data unavailable' — it never
  guesses."
- Scroll: pools table with pool age, OHLCV chart, comparables in the same
  category.

## 1:10–1:50 — Wallet exposure (differentiator)
"Now the part other tools skip: what does this token mean for *my* wallet?"
Paste wallet → exposure overlay: token value, % of wallet, category
holdings. "The agent flags overexposure before you add more."

## 1:50–2:30 — The agent acts on its own
Add token to watchlist. Show a re-check producing an alert (price move /
liquidity drop / new flag). "The agent keeps watching Solana pools and
holders on a schedule and alerts on change — it doesn't just answer once."

## 2:30–3:00 — Close
- Shareable memo URL + JSON API (`/api/memo/:id`) for other agents/tools.
- "Built in three days on the CoinGecko API — onchain token info, pools,
  holders, and wallet endpoints — all Solana-native. Data by Coingecko API.
  Repo and live demo are linked in the submission. Thank you."

## Recording checklist
- [ ] Use a real token with interesting flags (live data if key arrived;
      otherwise fixture-mode banner must NOT be visible — wait for key or
      record after key lands; never fake live data)
- [ ] Browser zoom ~110%, clean profile, no personal tabs visible
- [ ] Captions on (many judges watch muted)
- [ ] Upload unlisted/public link (YouTube/Loom/X), test in private window
