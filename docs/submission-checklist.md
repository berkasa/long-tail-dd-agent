# Submission Checklist — Long Tail (AI Agents track)

Deadline: **Wed 16 Dec 2026 08:59 WIT** (Tue 15 Dec 23:59 UTC). Submit by
15 Dec evening WIT; never in the final hour.

## Required by the listing
- [ ] Live app/demo link (hosted, works without login)
- [ ] Public GitHub repo (Van's GitHub account `berkasa` — Van creates/pushes)
- [ ] Demo video ≤ 3 min, public link (YouTube/Loom/X)
- [ ] README: setup steps, `.env.example`, "How CoinGecko API is used",
      "How Solana is used", 2–4 screenshots, built-from-12-Dec statement
- [ ] Submission form fields: project name, CoinGecko API role, Solana use,
      team X names (`van_2612`), repo URL, video URL
- [ ] Earn credit: submission may consume 1 of Van's 3 credits (unverified)

## Hard rules (disqualifiers)
- [ ] No API key anywhere in repo/history/client code (`.env` gitignored;
      verify with `git log -p | grep -i coingecko` sanity + secret scan)
- [ ] No fabricated results: demo video uses real data; fixture mode is
      labeled in UI and never presented as live
- [ ] Not a Builder Kit recipe reskin: original build, own architecture
- [ ] One project, one track (AI Agents only)
- [ ] "Data by Coingecko API" attribution on every data screen
- [ ] Our risk score labeled as our computation everywhere
- [ ] Judge can run it: clean clone → `cp .env.example .env` → add key →
      `npm install && npm start` (test in a fresh directory)

## Van's taps (in order)
1. [ ] Analyst API form (tally.so/r/4arjxO) — deadline 13 Dec 08:59 WIT
2. [ ] Screenshot AI Agents listing submission count (saturation check)
3. [ ] KYC-at-payout stance + Solana payout wallet choice
4. [ ] GitHub: create public repo, push (Muse prepares exact commands)
5. [ ] Hosted demo: choose host (Render/Railway/Vercel free tier) + deploy
6. [ ] Record/upload demo video (script in docs/demo-video-script.md)
7. [ ] Submit on the AI Agents listing + screenshot confirmation
8. [ ] Agentic Engineering grant: tap Apply Now (verify form opens despite
       paused flag) → Muse prepares solana.new session files + draft

## Timeline
- 12 Dec: core build (data layer, memo engine, UI) — demo-able in fixture mode
- 13 Dec: Analyst key lands (expected) → live-data verification, wallet
  overlay live test, screenshots
- 14 Dec: polish, hosted deploy, judge-run test from clean clone
- 15 Dec: video record/upload, final README, submit
- 16 Dec 08:59 WIT: deadline (buffer only)
