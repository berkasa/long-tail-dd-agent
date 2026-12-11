/**
 * Server-side HTML rendering for the Solana Token Due-Diligence Agent.
 *
 * Rules enforced here:
 * - EVERY interpolated string is HTML-escaped (token names/descriptions are untrusted).
 * - Every figure carries a source chip linking to its raw-response viewer anchor.
 * - `value === null` renders an explicit "data unavailable" state, never an invented number.
 * - Every page carries the "Data by Coingecko API" attribution; fixture mode shows the demo banner.
 * - No external assets: inline SVG only, system fonts via /styles.css.
 */
import type {
  DataMode,
  Figure,
  FlagSeverity,
  Memo,
  MemoSection,
  OhlcvPoint,
  RiskFlag,
  SourceRef,
  TokenBundle,
  WatchEntry,
} from "./types.js";

export type PageMode = "live" | "fixture" | "mixed";

export const DEMO_BANNER_TEXT =
  "Demo mode — showing recorded sample responses; add a CoinGecko API key for live data";
export const ATTRIBUTION_TEXT = "Data by Coingecko API";
export const RISK_SCORE_LABEL =
  "Our risk score — computed by this agent from CoinGecko data (not a CoinGecko field)";

const WSOL_ADDRESS = "So11111111111111111111111111111111111111112";

/* ------------------------------------------------------------------ */
/* Escaping + formatting helpers                                       */
/* ------------------------------------------------------------------ */

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Attribute values get the same treatment as text content. */
export const escapeAttr = escapeHtml;

export function endpointSlug(endpoint: string): string {
  const slug = endpoint
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "source";
}

function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "data unavailable";
  const abs = Math.abs(n);
  if (abs !== 0 && abs < 0.01) return `$${n.toPrecision(4)}`;
  if (abs >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 4, minimumFractionDigits: 2 })}`;
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "data unavailable";
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "data unavailable";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "data unavailable";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
}

function fmtDateShort(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function truncateMiddle(s: string, head = 8, tail = 6): string {
  if (s.length <= head + tail + 1) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

function isSafeHttpUrl(u: string | null | undefined): u is string {
  return typeof u === "string" && /^https?:\/\//i.test(u);
}

/* ------------------------------------------------------------------ */
/* Source chips + raw-response registry                                */
/* ------------------------------------------------------------------ */

interface RawEntry {
  slug: string;
  label: string;
  source: SourceRef;
}

/** Collect every distinct source in the bundle + memo figures, keyed by anchor slug. */
function collectRawEntries(memo: Memo): RawEntry[] {
  const bySlug = new Map<string, RawEntry>();
  const add = (label: string, source: SourceRef | undefined): void => {
    if (!source) return;
    const slug = endpointSlug(source.endpoint);
    if (!bySlug.has(slug)) bySlug.set(slug, { slug, label, source });
  };
  const b = memo.bundle;
  add("Token price", b.price.source);
  add("Token info", b.info.source);
  add("Market & pools", b.market.source);
  add("OHLCV candles", b.ohlcv.source);
  add("Holders", b.holders.source);
  add("Comparables", b.comparables.source);
  if (b.walletExposure) add("Wallet exposure", b.walletExposure.source);
  for (const section of memo.sections) {
    for (const f of section.figures) add(f.label, f.source);
  }
  for (const flag of memo.flags) {
    for (const f of flag.figures) add(f.label, f.source);
  }
  return [...bySlug.values()];
}

function modeSpan(mode: DataMode): string {
  return `<span class="mode ${escapeAttr(mode)}">${escapeHtml(mode)}</span>`;
}

function sourceChip(source: SourceRef): string {
  const slug = endpointSlug(source.endpoint);
  const shortEndpoint = source.endpoint.length > 52 ? `${source.endpoint.slice(0, 52)}…` : source.endpoint;
  return `<a class="chip" href="#raw-${escapeAttr(slug)}" title="View raw response for ${escapeAttr(source.endpoint)}">⛓ ${escapeHtml(shortEndpoint)} ${modeSpan(source.mode)}</a>`;
}

function renderRawViewer(entries: RawEntry[]): string {
  if (entries.length === 0) return "";
  const cards = entries
    .map((e) => {
      const s = e.source;
      let rawText: string;
      if (s.raw === undefined) {
        rawText = "(no raw body was captured for this source — see the note above)";
      } else {
        try {
          rawText = JSON.stringify(s.raw, null, 2) ?? String(s.raw);
        } catch {
          rawText = String(s.raw);
        }
      }
      const note = s.note ? `<div><strong>Note:</strong> ${escapeHtml(s.note)}</div>` : "";
      const urlLine = isSafeHttpUrl(s.url)
        ? `<div><strong>Request URL:</strong> <span class="mono">${escapeHtml(s.url)}</span></div>`
        : `<div><strong>Request URL:</strong> <span class="mono">${escapeHtml(s.url)}</span></div>`;
      return `<div class="raw-card" id="raw-${escapeAttr(e.slug)}">
        <h3>${escapeHtml(e.label)} — ${escapeHtml(s.endpoint)}</h3>
        <div class="raw-meta">
          <div><strong>Endpoint:</strong> <span class="mono">${escapeHtml(s.endpoint)}</span></div>
          ${urlLine}
          <div><strong>Fetched:</strong> ${escapeHtml(fmtDate(s.fetchedAt))} &nbsp;·&nbsp; <strong>Mode:</strong> ${modeSpan(s.mode)}</div>
          ${note}
        </div>
        <details class="raw-json"><summary>Raw JSON response</summary><pre>${escapeHtml(rawText)}</pre></details>
      </div>`;
    })
    .join("\n");
  return `<section class="card" id="raw-responses" aria-label="Raw API responses">
    <h2>Raw responses — audit every figure</h2>
    <p class="muted">Each source chip above links to the exact response it came from. Nothing on this page is shown without one of these behind it.</p>
    <div class="form-row">
      <button type="button" class="btn secondary small" data-details-toggle="open">Expand all raw JSON</button>
      <button type="button" class="btn secondary small" data-details-toggle="close">Collapse all</button>
    </div>
    ${cards}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

interface LayoutOpts {
  title: string;
  mode: PageMode;
  body: string;
  description?: string;
}

function layout(opts: LayoutOpts): string {
  const banner =
    opts.mode === "fixture"
      ? `<div class="demo-banner" role="note">${escapeHtml(DEMO_BANNER_TEXT)}</div>`
      : opts.mode === "mixed"
        ? `<div class="demo-banner" role="note">Mixed data — some figures below come from recorded sample responses; add a CoinGecko API key for fully live data</div>`
        : "";
  const modePill =
    opts.mode === "live"
      ? `<span class="mode-pill live">Live data</span>`
      : opts.mode === "fixture"
        ? `<span class="mode-pill fixture">Demo mode</span>`
        : `<span class="mode-pill fixture">Mixed data</span>`;
  const desc = opts.description
    ? `<meta name="description" content="${escapeAttr(opts.description)}">`
    : `<meta name="description" content="Solana Token Due-Diligence Agent — paste a Solana token, get a sourced due-diligence memo. Data by Coingecko API.">`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)} — Solana Token DD Agent</title>
${desc}
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<header class="site-header">
  <div class="inner">
    <a class="brand" href="/">
      <span class="mark" aria-hidden="true">◎</span>
      <span>Solana Token DD Agent<small>Due diligence, sourced — not vibes</small></span>
    </a>
    ${modePill}
    <nav class="main" aria-label="Main">
      <a href="/">Analyze</a>
      <a href="/watchlist">Watchlist</a>
      <a href="/healthz">Health</a>
    </nav>
  </div>
</header>
${banner}
<main class="wrap">
${opts.body}
<footer class="site">
  <p class="attribution">${escapeHtml(ATTRIBUTION_TEXT)}</p>
  <p>Every figure on this site is traced to a CoinGecko API response you can inspect in the raw-response viewer. Figures marked “our computation” are derived by this agent from that data. This is research tooling, not financial advice — always verify before you trade.</p>
  <p class="faint">Built for the CoinGecko × Superteam “Long Tail” hackathon — AI Agents track.</p>
</footer>
</main>
<script src="/app.js" defer></script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* Landing page                                                        */
/* ------------------------------------------------------------------ */

export interface LandingOpts {
  mode: PageMode;
  recentMemos: Memo[];
  watches: WatchEntry[];
}

function scoreTag(score: number | null): string {
  if (score === null) return `<span class="score-tag none">not scored</span>`;
  const cls = score >= 70 ? "good" : score >= 40 ? "mid" : "bad";
  return `<span class="score-tag ${cls}">risk score ${escapeHtml(String(Math.round(score)))}/100</span>`;
}

function memoListItem(m: Memo): string {
  const name = m.tokenName ?? m.tokenSymbol ?? truncateMiddle(m.tokenAddress);
  const symbol = m.tokenSymbol ? ` (${m.tokenSymbol})` : "";
  return `<li>
    <a class="title" href="/memo/${escapeAttr(encodeURIComponent(m.id))}">${escapeHtml(name)}${escapeHtml(symbol)}</a>
    ${scoreTag(m.ourRiskScore)}
    <div class="small muted">${escapeHtml(m.verdict)}</div>
    <div class="small faint"><span class="mono">${escapeHtml(truncateMiddle(m.tokenAddress, 10, 8))}</span> · ${escapeHtml(fmtDate(m.createdAt))} · ${escapeHtml(m.dataMode)} data</div>
  </li>`;
}

export function renderLanding(opts: LandingOpts): string {
  const recent =
    opts.recentMemos.length > 0
      ? `<ul class="memo-list">${opts.recentMemos.map(memoListItem).join("\n")}</ul>`
      : `<p class="muted">No memos yet — run your first analysis above, or try a demo token.</p>`;

  const watchTeaser =
    opts.watches.length > 0
      ? `<ul class="watch-list">${opts.watches
          .slice(0, 4)
          .map((w) => {
            const label = w.label ?? truncateMiddle(w.tokenAddress, 10, 8);
            const alerts = w.alerts.length;
            return `<li><a class="title" href="/watchlist">${escapeHtml(label)}</a>
              <div class="small muted"><span class="mono">${escapeHtml(truncateMiddle(w.tokenAddress, 10, 8))}</span> · ${alerts} alert${alerts === 1 ? "" : "s"} · last checked ${escapeHtml(w.lastCheckedAt ? fmtDate(w.lastCheckedAt) : "never")}</div></li>`;
          })
          .join("\n")}</ul>
         <p><a href="/watchlist">Open the full watchlist →</a></p>`
      : `<p class="muted">Nothing on watch yet. Analyze a token, then add it to the watchlist to get price, liquidity, holder and risk-flag change alerts.</p>
         <p><a href="/watchlist">Go to watchlist →</a></p>`;

  const body = `
<section class="hero">
  <h1>Paste a Solana token.<br>Get a <span class="grad">sourced due-diligence memo</span> — not vibes.</h1>
  <p class="lede">This agent pulls live CoinGecko on-chain data for any Solana token — price, liquidity, holders, authorities, pools and comparables — then writes a memo where <strong>every figure links to the raw API response behind it</strong>. Add your wallet to see your personal exposure overlay.</p>
  <div class="badges">
    <span class="badge"><b>Sourced</b> every number, raw JSON attached</span>
    <span class="badge"><b>Honest</b> gaps shown, never invented</span>
    <span class="badge"><b>Watchable</b> change alerts on re-check</span>
    <span class="badge"><b>${escapeHtml(ATTRIBUTION_TEXT)}</b></span>
  </div>
</section>

<section class="card" aria-label="Analyze a token">
  <h2>Run a due-diligence check</h2>
  <p class="muted">Paste a Solana token mint address, or type a ticker (e.g. BONK) and the agent will resolve it. Wallet is optional and only used for the exposure overlay — it is never asked to sign anything.</p>
  <form class="analyze" method="post" action="/analyze" data-loading="Agent is gathering data…">
    <label class="field">Token address or ticker
      <input class="mono-input" type="text" name="token" required autocomplete="off" spellcheck="false" placeholder="e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 or BONK">
    </label>
    <label class="field">Your wallet <span class="hint">(optional — adds a wallet-exposure overlay)</span>
      <input class="mono-input" type="text" name="wallet" autocomplete="off" spellcheck="false" placeholder="Solana wallet address (optional)">
    </label>
    <div><button class="btn" type="submit">Analyze token →</button></div>
  </form>
  <div class="demo-links" aria-label="Demo tokens">
    <span class="muted small" style="align-self:center">Try a demo token:</span>
    <a href="/analyze?token=${escapeAttr(WSOL_ADDRESS)}">Wrapped SOL</a>
    <a href="/analyze?token=BONK">BONK</a>
    <a href="/analyze?token=JUP">JUP</a>
  </div>
</section>

<section class="card" aria-label="How it works">
  <h2>How it works</h2>
  <div class="grid cols-3">
    <div><div class="step-num">1</div><h3>Resolve &amp; gather</h3><p class="muted">The agent resolves your input to a Solana mint, then fetches price, token info, pools, OHLCV, holders and category comparables from the CoinGecko API.</p></div>
    <div><div class="step-num">2</div><h3>Memo with receipts</h3><p class="muted">Risk flags (live mint/freeze authority, thin liquidity, holder concentration, young pools…) are computed from those figures — each one chip-linked to its raw response.</p></div>
    <div><div class="step-num">3</div><h3>Watch for changes</h3><p class="muted">Save the memo, share its URL, and add the token to your watchlist. Re-checks flag price moves, liquidity drops and new or cleared risk flags.</p></div>
  </div>
</section>

<div class="grid cols-2">
  <section class="card" aria-label="Recent memos">
    <h2>Recent memos</h2>
    ${recent}
  </section>
  <section class="card" aria-label="Watchlist teaser">
    <h2>Watchlist</h2>
    ${watchTeaser}
  </section>
</div>`;

  return layout({ title: "Analyze a Solana token", mode: opts.mode, body });
}

/* ------------------------------------------------------------------ */
/* Memo page                                                           */
/* ------------------------------------------------------------------ */

const SEVERITY_RANK: Record<FlagSeverity, number> = { critical: 3, warning: 2, info: 1, ok: 0 };

function worstSeverity(flags: RiskFlag[]): FlagSeverity {
  let worst: FlagSeverity = "ok";
  for (const f of flags) {
    if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[worst]) worst = f.severity;
  }
  return worst;
}

function figureTable(figures: Figure[]): string {
  if (figures.length === 0) return "";
  const rows = figures
    .map((f) => {
      const unavailable = f.rawValue === null;
      return `<tr><td>${escapeHtml(f.label)}</td><td class="value${unavailable ? " unavailable" : ""}">${escapeHtml(f.display)}</td><td>${sourceChip(f.source)}</td></tr>`;
    })
    .join("\n");
  return `<div class="table-scroll"><table>
    <thead><tr><th scope="col">Figure</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function renderFlag(flag: RiskFlag): string {
  return `<article class="flag ${escapeAttr(flag.severity)}">
    <span class="sev ${escapeAttr(flag.severity)}">${escapeHtml(flag.severity)}</span>
    <h3>${escapeHtml(flag.title)}</h3>
    <p>${escapeHtml(flag.detail)}</p>
    ${figureTable(flag.figures)}
  </article>`;
}

function renderSection(section: MemoSection): string {
  const lines = section.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n");
  return `<section class="card" id="section-${escapeAttr(endpointSlug(section.id))}">
    <h2>${escapeHtml(section.title)}</h2>
    ${lines}
    ${figureTable(section.figures)}
  </section>`;
}

function riskDial(score: number | null): string {
  if (score === null) {
    return `<div class="dial-card">
      <svg viewBox="0 0 160 160" width="150" height="150" role="img" aria-label="Risk score not available">
        <circle cx="80" cy="80" r="66" fill="none" stroke="#243352" stroke-width="14"/>
        <text x="80" y="88" text-anchor="middle" fill="#9fb0c9" font-size="20" font-weight="700">n/a</text>
      </svg>
      <div class="dial-label"><strong>Not scored</strong> — too little data returned to score this token honestly. See the data-gaps section below.</div>
      <div class="dial-label">${escapeHtml(RISK_SCORE_LABEL)}</div>
    </div>`;
  }
  const clamped = Math.max(0, Math.min(100, score));
  const r = 66;
  const circumference = 2 * Math.PI * r;
  const filled = (clamped / 100) * circumference;
  const color = clamped >= 70 ? "#3ddc97" : clamped >= 40 ? "#ffb648" : "#ff5c5c";
  const band = clamped >= 70 ? "lower risk" : clamped >= 40 ? "elevated risk" : "high risk";
  return `<div class="dial-card">
    <svg viewBox="0 0 160 160" width="150" height="150" role="img" aria-label="${escapeAttr(RISK_SCORE_LABEL)}: ${escapeAttr(String(Math.round(clamped)))} out of 100, ${escapeAttr(band)}">
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="#243352" stroke-width="14"/>
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
        stroke-dasharray="${filled.toFixed(1)} ${(circumference - filled).toFixed(1)}" transform="rotate(-90 80 80)"/>
      <text x="80" y="80" text-anchor="middle" fill="#e8eef8" font-size="34" font-weight="800">${escapeHtml(String(Math.round(clamped)))}</text>
      <text x="80" y="102" text-anchor="middle" fill="#9fb0c9" font-size="12">/ 100 · ${escapeHtml(band)}</text>
    </svg>
    <div class="dial-label"><strong>${escapeHtml(RISK_SCORE_LABEL)}</strong><br>100 = lowest risk. CoinGecko's own GT Score, when returned, is shown separately in the snapshot.</div>
  </div>`;
}

function sparkline(points: OhlcvPoint[]): string {
  if (!points || points.length < 2) {
    return `<div class="unavailable-box"><strong>Price chart unavailable.</strong> Fewer than two OHLCV candles were returned for this token's pool, so no chart is drawn — the agent does not fabricate candles.</div>`;
  }
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const closes = sorted.map((p) => p.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || Math.abs(max) || 1;
  const W = 720;
  const H = 170;
  const padX = 10;
  const padTop = 14;
  const padBottom = 26;
  const innerW = W - padX * 2;
  const innerH = H - padTop - padBottom;
  const x = (i: number): number => padX + (i / (sorted.length - 1)) * innerW;
  const y = (v: number): number => padTop + (1 - (v - min) / range) * innerH;
  const line = sorted.map((p, i) => `${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ");
  const area = `${padX},${(H - padBottom).toFixed(1)} ${line} ${(W - padX).toFixed(1)},${(H - padBottom).toFixed(1)}`;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const trendUp = last.close >= first.close;
  const stroke = trendUp ? "#3ddc97" : "#ff5c5c";
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="OHLCV close-price sparkline, ${escapeAttr(String(sorted.length))} candles, from ${escapeAttr(fmtUsd(first.close))} to ${escapeAttr(fmtUsd(last.close))}">
    <polygon points="${area}" fill="${stroke}" opacity="0.14"/>
    <polyline points="${line}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(sorted.length - 1).toFixed(1)}" cy="${y(last.close).toFixed(1)}" r="4" fill="${stroke}"/>
    <text x="${padX}" y="12" fill="#9fb0c9" font-size="12">high ${escapeHtml(fmtUsd(max))}</text>
    <text x="${W - padX}" y="12" text-anchor="end" fill="#9fb0c9" font-size="12">low ${escapeHtml(fmtUsd(min))}</text>
    <text x="${padX}" y="${H - 6}" fill="#7286a3" font-size="12">${escapeHtml(fmtDateShort(first.t))}</text>
    <text x="${W - padX}" y="${H - 6}" text-anchor="end" fill="#7286a3" font-size="12">${escapeHtml(fmtDateShort(last.t))} · last ${escapeHtml(fmtUsd(last.close))}</text>
  </svg>
  <p class="small muted">${escapeHtml(String(sorted.length))} OHLCV candles (close prices) for the token's top pool. Chart drawn server-side from the sourced candles below — no external chart service.</p>`;
}

function statCard(label: string, value: string, source: SourceRef): string {
  const unavailable = value === "data unavailable";
  return `<div class="stat"><div class="k">${escapeHtml(label)}</div><div class="v${unavailable ? " unavailable" : ""}">${escapeHtml(value)}</div>${sourceChip(source)}</div>`;
}

function snapshotCards(b: TokenBundle): string {
  const price = b.price.value?.priceUsd ?? b.market.value?.priceUsd ?? null;
  const priceSource = b.price.value?.priceUsd != null ? b.price.source : b.market.source;
  const change = b.price.value?.change24hPct ?? b.market.value?.priceChange24hPct ?? null;
  const holderCount = b.info.value?.holderCount ?? b.holders.value?.holderCount ?? null;
  const holderSource = b.info.value?.holderCount != null ? b.info.source : b.holders.source;
  const gt = b.info.value?.gtScore ?? null;
  return `<div class="snapshot">
    ${statCard("Price (USD)", fmtUsd(price), priceSource)}
    ${statCard("24h change", fmtPct(change), priceSource)}
    ${statCard("Market cap", fmtUsd(b.market.value?.marketCapUsd ?? null), b.market.source)}
    ${statCard("Total liquidity (reserves)", fmtUsd(b.market.value?.totalReserveUsd ?? null), b.market.source)}
    ${statCard("Volume 24h", fmtUsd(b.market.value?.volume24hUsd ?? null), b.market.source)}
    ${statCard("Holders", fmtNum(holderCount), holderSource)}
    ${statCard("CoinGecko GT Score", gt === null ? "data unavailable" : `${fmtNum(gt)} / 100`, b.info.source)}
    ${statCard("FDV", fmtUsd(b.market.value?.fdvUsd ?? null), b.market.source)}
  </div>`;
}

function poolsTable(b: TokenBundle): string {
  const pools = b.market.value?.topPools ?? [];
  if (b.market.value === null) {
    return `<div class="unavailable-box"><strong>Pool data unavailable.</strong> ${escapeHtml(b.market.source.note ?? "The market endpoint returned no usable data.")} ${sourceChip(b.market.source)}</div>`;
  }
  if (pools.length === 0) {
    return `<div class="unavailable-box"><strong>No pools returned.</strong> The market response listed no top pools for this token. ${sourceChip(b.market.source)}</div>`;
  }
  const rows = pools
    .map((p) => {
      const txns = p.transactions24h
        ? `${fmtNum(p.transactions24h.buys)} buys / ${fmtNum(p.transactions24h.sells)} sells`
        : "data unavailable";
      return `<tr>
        <td>${escapeHtml(p.name ?? "data unavailable")}<br><span class="mono faint">${escapeHtml(truncateMiddle(p.address, 8, 6))}</span></td>
        <td>${escapeHtml(p.dexId ?? "data unavailable")}</td>
        <td class="value">${escapeHtml(fmtUsd(p.baseTokenPriceUsd))}</td>
        <td class="value">${escapeHtml(fmtUsd(p.reserveUsd))}</td>
        <td class="value">${escapeHtml(fmtUsd(p.volume24hUsd))}</td>
        <td>${escapeHtml(txns)}</td>
        <td>${escapeHtml(p.poolCreatedAt ? fmtDate(p.poolCreatedAt) : "data unavailable")}</td>
      </tr>`;
    })
    .join("\n");
  return `<div class="table-scroll"><table>
    <thead><tr><th scope="col">Pool</th><th scope="col">DEX</th><th scope="col">Price</th><th scope="col">Reserve</th><th scope="col">Volume 24h</th><th scope="col">Txns 24h</th><th scope="col">Created</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p>${sourceChip(b.market.source)}</p>`;
}

function holdersTable(b: TokenBundle): string {
  if (b.holders.value === null) {
    return `<div class="unavailable-box"><strong>Holder data unavailable.</strong> ${escapeHtml(b.holders.source.note ?? "The holders endpoint returned no usable data.")} ${sourceChip(b.holders.source)}</div>`;
  }
  const h = b.holders.value;
  if (h.topHolders.length === 0) {
    return `<div class="unavailable-box"><strong>No top holders returned.</strong> The holders response was empty for this token. ${sourceChip(b.holders.source)}</div>`;
  }
  const rows = h.topHolders
    .map(
      (holder, i) => `<tr><td>${escapeHtml(String(i + 1))}</td><td><span class="mono">${escapeHtml(truncateMiddle(holder.address, 10, 8))}</span></td><td class="value">${escapeHtml(holder.percentage === null ? "data unavailable" : `${holder.percentage.toFixed(2)}%`)}</td><td>${escapeHtml(holder.amount ?? "data unavailable")}</td></tr>`,
    )
    .join("\n");
  // The live top_holders response carries no holder count; token info does
  // (holders.count). Fall back to it, labeled, instead of printing
  // "data unavailable" next to a count the memo already shows.
  const countFromInfo = h.holderCount === null && b.info.value?.holderCount != null;
  const displayCount = h.holderCount ?? b.info.value?.holderCount ?? null;
  const countLabel = countFromInfo ? " (from token info)" : "";
  const share =
    h.topNSharePct === null
      ? `<p class="muted">Top-holder share could not be computed from the returned percentages.</p>`
      : `<p><strong>Top ${escapeHtml(String(h.topHolders.length))} holders control ${escapeHtml(h.topNSharePct.toFixed(2))}% of supply</strong> <span class="muted">(our computation — sum of the percentages CoinGecko returned; holder count: ${escapeHtml(fmtNum(displayCount))}${countLabel}).</span></p>`;
  return `${share}<div class="table-scroll"><table>
    <thead><tr><th scope="col">#</th><th scope="col">Holder</th><th scope="col">Share of supply</th><th scope="col">Amount</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p>${sourceChip(b.holders.source)}</p>`;
}

function comparablesTable(b: TokenBundle): string {
  if (b.comparables.value === null) {
    return `<div class="unavailable-box"><strong>Comparables unavailable.</strong> ${escapeHtml(b.comparables.source.note ?? "No category comparables were returned.")} ${sourceChip(b.comparables.source)}</div>`;
  }
  const c = b.comparables.value;
  if (c.coins.length === 0) {
    return `<div class="unavailable-box"><strong>No comparables returned.</strong> ${escapeHtml(c.categoryName ? `Category: ${c.categoryName}.` : "No category was identified for this token.")} ${sourceChip(b.comparables.source)}</div>`;
  }
  const rows = c.coins
    .map(
      (coin) => `<tr><td>${escapeHtml(coin.symbol ?? "—")}</td><td>${escapeHtml(coin.name ?? "data unavailable")}</td><td class="value">${escapeHtml(fmtUsd(coin.priceUsd))}</td><td class="value">${escapeHtml(fmtUsd(coin.marketCapUsd))}</td><td class="value">${escapeHtml(fmtPct(coin.change24hPct))}</td></tr>`,
    )
    .join("\n");
  const cat = c.categoryName ? `<p class="muted">Category: <strong>${escapeHtml(c.categoryName)}</strong> — peers below are CoinGecko's category members, shown for scale, not endorsement.</p>` : "";
  return `${cat}<div class="table-scroll"><table>
    <thead><tr><th scope="col">Symbol</th><th scope="col">Name</th><th scope="col">Price</th><th scope="col">Market cap</th><th scope="col">24h</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p>${sourceChip(b.comparables.source)}</p>`;
}

function walletExposureSection(b: TokenBundle): string {
  if (b.walletExposure === null) {
    return `<section class="card" id="wallet-exposure">
      <h2>Wallet exposure overlay</h2>
      <p class="muted">No wallet was provided for this memo, so there is no personal exposure to overlay. Re-run the analysis with your wallet address to see how much of your portfolio this token represents, your PnL on it, and your other holdings in its category.</p>
      <form class="analyze" method="post" action="/analyze" data-loading="Agent is gathering data…">
        <input type="hidden" name="token" value="${escapeAttr(b.address)}">
        <label class="field">Your wallet
          <input class="mono-input" type="text" name="wallet" required autocomplete="off" spellcheck="false" placeholder="Solana wallet address">
        </label>
        <div><button class="btn secondary" type="submit">Re-run with wallet overlay →</button></div>
      </form>
    </section>`;
  }
  const we = b.walletExposure;
  if (we.value === null) {
    return `<section class="card" id="wallet-exposure">
      <h2>Wallet exposure overlay</h2>
      <div class="unavailable-box"><strong>Wallet exposure unavailable.</strong> ${escapeHtml(we.source.note ?? "The wallet balances endpoint returned no usable data for this wallet.")}</div>
      <p>${sourceChip(we.source)}</p>
    </section>`;
  }
  const v = we.value;
  const exposure =
    v.exposurePct === null ? "data unavailable" : `${v.exposurePct.toFixed(2)}% of wallet (our computation)`;
  const pnlRows = v.pnl
    ? `<tr><td>Realized PnL</td><td class="value">${escapeHtml(fmtUsd(v.pnl.realizedUsd))}</td><td>${sourceChip(we.source)}</td></tr>
       <tr><td>Unrealized PnL</td><td class="value">${escapeHtml(fmtUsd(v.pnl.unrealizedUsd))}</td><td>${sourceChip(we.source)}</td></tr>`
    : "";
  const categoryRows =
    v.categoryHoldings.length > 0
      ? `<h3>Other holdings in this token's category</h3>
         <div class="table-scroll"><table><thead><tr><th scope="col">Symbol</th><th scope="col">Value</th></tr></thead>
         <tbody>${v.categoryHoldings.map((h) => `<tr><td>${escapeHtml(h.symbol ?? "data unavailable")}</td><td class="value">${escapeHtml(fmtUsd(h.valueUsd))}</td></tr>`).join("\n")}</tbody></table></div>`
      : `<p class="muted">No other holdings in this token's CoinGecko category were returned for this wallet.</p>`;
  return `<section class="card" id="wallet-exposure">
    <h2>Wallet exposure overlay</h2>
    <p class="muted">Wallet <span class="mono">${escapeHtml(truncateMiddle(v.wallet, 10, 8))}</span> — read-only balances; this agent never asks for signatures.</p>
    <div class="table-scroll"><table>
      <thead><tr><th scope="col">Figure</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
      <tbody>
        <tr><td>Your holding of this token</td><td class="value">${escapeHtml(fmtUsd(v.tokenValueUsd))}${v.tokenAmount ? ` <span class="muted">(${escapeHtml(v.tokenAmount)} tokens)</span>` : ""}</td><td>${sourceChip(we.source)}</td></tr>
        <tr><td>Wallet total (returned balances)</td><td class="value">${escapeHtml(fmtUsd(v.walletTotalUsd))}</td><td>${sourceChip(we.source)}</td></tr>
        <tr><td>Exposure to this token</td><td class="value">${escapeHtml(exposure)}</td><td>${sourceChip(we.source)}</td></tr>
        ${pnlRows}
      </tbody></table></div>
    ${categoryRows}
  </section>`;
}

function dataGapsSection(b: TokenBundle): string {
  const gaps: { label: string; source: SourceRef }[] = [];
  const check = (label: string, value: unknown, source: SourceRef): void => {
    if (value === null || value === undefined) gaps.push({ label, source });
  };
  check("Token price", b.price.value, b.price.source);
  check("Token info (name, authorities, GT Score)", b.info.value, b.info.source);
  check("Market & pools", b.market.value, b.market.source);
  check("OHLCV candles", b.ohlcv.value, b.ohlcv.source);
  if (b.ohlcv.value && b.ohlcv.value.points.length < 2) {
    gaps.push({ label: "OHLCV candles (fewer than 2 returned — chart not drawn)", source: b.ohlcv.source });
  }
  check("Holders", b.holders.value, b.holders.source);
  check("Category comparables", b.comparables.value, b.comparables.source);
  if (b.walletExposure) check("Wallet exposure", b.walletExposure.value, b.walletExposure.source);

  if (gaps.length === 0) {
    return `<section class="card" id="data-gaps">
      <h2>Data gaps</h2>
      <p><span class="sev ok">complete</span> Every data block the agent requested returned usable data for this memo. Figures above still link to their raw responses so you can verify them yourself.</p>
    </section>`;
  }
  const items = gaps
    .map(
      (g) => `<div class="gap-item"><strong>${escapeHtml(g.label)} — data unavailable.</strong>
        ${g.source.note ? `<span>${escapeHtml(g.source.note)}</span>` : `<span>The endpoint returned no usable value.</span>`}
        <div>${sourceChip(g.source)}</div></div>`,
    )
    .join("\n");
  return `<section class="card" id="data-gaps">
    <h2>Data gaps — shown honestly</h2>
    <p class="muted">The agent never fills a gap with an invented number. Anything it could not source is listed here, and any verdict above is based only on the data that did return.</p>
    ${items}
  </section>`;
}

export function renderMemoPage(memo: Memo): string {
  const b = memo.bundle;
  const worst = worstSeverity(memo.flags);
  const titleName = memo.tokenName ?? memo.tokenSymbol ?? truncateMiddle(memo.tokenAddress, 10, 8);
  const symbolPart = memo.tokenSymbol ? ` (${memo.tokenSymbol})` : "";
  const info = b.info.value;
  const image =
    info && isSafeHttpUrl(info.imageUrl)
      ? `<img src="${escapeAttr(info.imageUrl)}" alt="${escapeAttr(`${titleName} token image`)}" width="56" height="56" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
      : "";
  const websites =
    info && info.websites.length > 0
      ? `<div class="small muted">Project links (from CoinGecko token info — verify before trusting): ${info.websites
          .filter(isSafeHttpUrl)
          .map((u) => `<a href="${escapeAttr(u)}" rel="noopener noreferrer nofollow" target="_blank">${escapeHtml(u)}</a>`)
          .join(" · ")}</div>`
      : "";
  // Live token descriptions can run to thousands of characters and would
  // bury the verdict below the fold. Show a word-boundary excerpt; the
  // full text stays verbatim in the raw-response viewer and JSON API.
  const description = info?.description
    ? (() => {
        const full = info.description;
        if (full.length <= 420) return `<p class="muted">${escapeHtml(full)}</p>`;
        const cut = full.slice(0, 420);
        const excerpt = cut.slice(0, Math.max(cut.lastIndexOf(" "), 200));
        return `<p class="muted">${escapeHtml(excerpt)}… <span class="small">(excerpt — full description in the raw token-info response below)</span></p>`;
      })()
    : "";
  const resolvedNote =
    b.resolvedVia === "ticker" && b.tickerQuery
      ? `<span class="badge">Resolved from ticker search: <b>${escapeHtml(b.tickerQuery)}</b></span>`
      : `<span class="badge">Resolved from pasted address</span>`;
  const sharePath = `/memo/${encodeURIComponent(memo.id)}`;
  const walletPrefill = b.walletExposure?.value?.wallet ?? "";

  const flagsHtml =
    memo.flags.length > 0
      ? memo.flags.map(renderFlag).join("\n")
      : `<article class="flag ok"><span class="sev ok">ok</span><h3>No risk flags triggered</h3><p>None of the agent's checks fired on the data that returned. That is not a safety guarantee — check the data-gaps section for anything that could not be verified.</p></article>`;

  const ohlcvSource = b.ohlcv.source;
  const ohlcvHtml =
    b.ohlcv.value === null
      ? `<div class="unavailable-box"><strong>OHLCV data unavailable.</strong> ${escapeHtml(ohlcvSource.note ?? "The OHLCV endpoint returned no usable candles.")}</div><p>${sourceChip(ohlcvSource)}</p>`
      : `${sparkline(b.ohlcv.value.points)}<p>${sourceChip(ohlcvSource)}</p>`;

  const body = `
<section class="card" aria-label="Token summary">
  <div class="token-head">
    ${image}
    <div>
      <h1>${escapeHtml(titleName)}${escapeHtml(symbolPart)}</h1>
      <div class="mono muted">${escapeHtml(memo.tokenAddress)}</div>
      <div class="small faint">Memo created ${escapeHtml(fmtDate(memo.createdAt))} · data mode: ${escapeHtml(memo.dataMode)} · <a href="/api/memo/${escapeAttr(encodeURIComponent(memo.id))}">JSON API</a></div>
    </div>
  </div>
  ${description}
  ${websites}
  <div class="badges" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${resolvedNote}<span class="badge">${escapeHtml(ATTRIBUTION_TEXT)}</span></div>
  <div class="share-row">
    <input id="share-url" type="text" readonly value="${escapeAttr(sharePath)}" aria-label="Shareable memo URL">
    <button type="button" class="btn secondary" data-copy-target="share-url">Copy share link</button>
  </div>
  <div class="copy-status" data-copy-status role="status"></div>
  <p class="small muted">This memo URL is shareable — anyone with the link sees this exact sourced memo, raw responses included.</p>
</section>

<section class="verdict ${escapeAttr(worst)}" aria-label="Verdict">
  <div class="vlabel">Agent verdict</div>
  <div class="vtext">${escapeHtml(memo.verdict)}</div>
  <div class="small muted">${escapeHtml(String(memo.flags.filter((f) => f.severity === "critical").length))} critical · ${escapeHtml(String(memo.flags.filter((f) => f.severity === "warning").length))} warning · ${escapeHtml(String(memo.flags.filter((f) => f.severity === "info").length))} info flags — details below, each traced to its figures.</div>
</section>

<div class="memo-top">
  <section class="card" aria-label="Risk score">${riskDial(memo.ourRiskScore)}</section>
  <section class="card" aria-label="Snapshot">
    <h2>Snapshot</h2>
    ${snapshotCards(b)}
    <p class="small muted">Snapshot figures are read directly from the sourced responses; full context is in the sections below.</p>
  </section>
</div>

<section class="card" id="flags" aria-label="Risk flags">
  <h2>Risk flags</h2>
  <p class="muted">Flags are computed by this agent from CoinGecko data using transparent thresholds — the figures that triggered each flag are attached to it.</p>
  ${flagsHtml}
</section>

${memo.sections.map(renderSection).join("\n")}

<section class="card" id="price-chart" aria-label="Price chart">
  <h2>Price chart (OHLCV)</h2>
  ${ohlcvHtml}
</section>

<section class="card" id="pools" aria-label="Top pools">
  <h2>Top pools &amp; liquidity</h2>
  ${poolsTable(b)}
</section>

<section class="card" id="holders" aria-label="Holders">
  <h2>Holder concentration</h2>
  ${holdersTable(b)}
</section>

<section class="card" id="comparables" aria-label="Comparables">
  <h2>Category comparables</h2>
  ${comparablesTable(b)}
</section>

${walletExposureSection(b)}

${dataGapsSection(b)}

<section class="card" aria-label="Add to watchlist">
  <h2>Watch this token</h2>
  <p class="muted">Add it to your watchlist and the agent will flag price moves, liquidity drops, holder changes and new or cleared risk flags on each re-check.</p>
  <form method="post" action="/watchlist" data-loading="Adding…">
    <input type="hidden" name="tokenAddress" value="${escapeAttr(memo.tokenAddress)}">
    <div class="form-row">
      <label class="field grow">Label <span class="hint">(optional)</span>
        <input type="text" name="label" value="${escapeAttr(memo.tokenSymbol ?? "")}" autocomplete="off">
      </label>
      <label class="field grow">Wallet <span class="hint">(optional)</span>
        <input class="mono-input" type="text" name="wallet" value="${escapeAttr(walletPrefill)}" autocomplete="off" spellcheck="false">
      </label>
      <button class="btn" type="submit">Add to watchlist</button>
    </div>
  </form>
  <p class="small"><a href="/">← Analyze another token</a> · <a href="/watchlist">Open watchlist</a></p>
</section>

${renderRawViewer(collectRawEntries(memo))}`;

  return layout({
    title: `${titleName}${symbolPart} — due-diligence memo`,
    mode: memo.dataMode,
    body,
    description: `Sourced due-diligence memo for ${titleName}${symbolPart} on Solana. Verdict: ${memo.verdict}. Data by Coingecko API.`,
  });
}

/* ------------------------------------------------------------------ */
/* Watchlist page                                                      */
/* ------------------------------------------------------------------ */

export interface WatchlistOpts {
  mode: PageMode;
  entries: WatchEntry[];
  flash?: string | null;
}

function snapshotTable(entry: WatchEntry): string {
  const s = entry.lastSnapshot;
  if (!s) {
    return `<p class="muted">No snapshot yet — run “Check now” to take the first reading. Future checks compare against it.</p>`;
  }
  const flags = s.flagIds.length > 0 ? s.flagIds.join(", ") : "none";
  return `<div class="table-scroll"><table>
    <thead><tr><th scope="col">Price</th><th scope="col">Liquidity</th><th scope="col">Holders</th><th scope="col">GT Score</th><th scope="col">Active flags</th><th scope="col">Checked</th></tr></thead>
    <tbody><tr>
      <td class="value">${escapeHtml(fmtUsd(s.priceUsd))}</td>
      <td class="value">${escapeHtml(fmtUsd(s.totalReserveUsd))}</td>
      <td class="value">${escapeHtml(fmtNum(s.holderCount))}</td>
      <td class="value">${escapeHtml(s.gtScore === null ? "data unavailable" : fmtNum(s.gtScore))}</td>
      <td>${escapeHtml(flags)}</td>
      <td>${escapeHtml(fmtDate(s.checkedAt))}</td>
    </tr></tbody></table></div>`;
}

function alertsList(entry: WatchEntry): string {
  if (entry.alerts.length === 0) {
    return `<p class="muted small">No alerts yet. Alerts appear here when a re-check detects a price move, liquidity drop, holder change, or a new/cleared risk flag.</p>`;
  }
  const items = [...entry.alerts]
    .sort((a, b2) => (a.at < b2.at ? 1 : -1))
    .map(
      (a) => `<div class="alert"><span class="kind">${escapeHtml(a.kind.replace(/_/g, " "))}</span> <span class="faint small">${escapeHtml(fmtDate(a.at))}</span><div>${escapeHtml(a.message)}</div></div>`,
    )
    .join("\n");
  return `<h3>Alerts (${escapeHtml(String(entry.alerts.length))})</h3>${items}`;
}

export function renderWatchlistPage(opts: WatchlistOpts): string {
  const flash = opts.flash ? `<div class="flash" role="status">${escapeHtml(opts.flash)}</div>` : "";
  const entriesHtml =
    opts.entries.length === 0
      ? `<div class="card"><h2>Nothing on watch yet</h2><p class="muted">Add a token above, or analyze one first and use “Add to watchlist” on its memo. The watcher re-checks entries on a schedule and records alerts here.</p></div>`
      : opts.entries
          .map((w) => {
            const label = w.label ?? truncateMiddle(w.tokenAddress, 10, 8);
            const analyzeQs = w.wallet
              ? `?token=${encodeURIComponent(w.tokenAddress)}&wallet=${encodeURIComponent(w.wallet)}`
              : `?token=${encodeURIComponent(w.tokenAddress)}`;
            return `<article class="card" id="watch-${escapeAttr(w.id)}">
              <h2>${escapeHtml(label)}</h2>
              <div class="mono muted">${escapeHtml(w.tokenAddress)}</div>
              <div class="small faint">Added ${escapeHtml(fmtDate(w.createdAt))}${w.wallet ? ` · wallet <span class="mono">${escapeHtml(truncateMiddle(w.wallet, 8, 6))}</span>` : ""} · last checked ${escapeHtml(w.lastCheckedAt ? fmtDate(w.lastCheckedAt) : "never")}</div>
              ${snapshotTable(w)}
              ${alertsList(w)}
              <div class="form-row" style="margin-top:14px">
                <form method="post" action="/watchlist/${escapeAttr(encodeURIComponent(w.id))}/check" data-loading="Checking…"><button class="btn small" type="submit">Check now</button></form>
                <a class="btn secondary small" href="/analyze${escapeAttr(analyzeQs)}">Fresh memo</a>
                <form method="post" action="/watchlist/${escapeAttr(encodeURIComponent(w.id))}/delete" data-confirm="Remove this token from your watchlist?"><button class="btn danger small" type="submit">Remove</button></form>
              </div>
            </article>`;
          })
          .join("\n");

  const body = `
<section class="hero" style="padding-top:36px">
  <h1 style="font-size:2rem">Watchlist — <span class="grad">change alerts</span></h1>
  <p class="lede">Watched tokens are re-checked against fresh CoinGecko data. Price moves, liquidity drops, holder changes and new or cleared risk flags land here as alerts. <span class="badge">${escapeHtml(ATTRIBUTION_TEXT)}</span></p>
</section>
${flash}
<section class="card" aria-label="Add to watchlist">
  <h2>Add a token to watch</h2>
  <form method="post" action="/watchlist" data-loading="Adding…">
    <div class="form-row">
      <label class="field grow">Token address
        <input class="mono-input" type="text" name="tokenAddress" required autocomplete="off" spellcheck="false" placeholder="Solana mint address">
      </label>
      <label class="field grow">Label <span class="hint">(optional)</span>
        <input type="text" name="label" autocomplete="off" placeholder="e.g. BONK">
      </label>
      <label class="field grow">Wallet <span class="hint">(optional)</span>
        <input class="mono-input" type="text" name="wallet" autocomplete="off" spellcheck="false">
      </label>
      <button class="btn" type="submit">Add</button>
    </div>
  </form>
</section>
${entriesHtml}
<p><a href="/">← Back to analyze</a></p>`;

  return layout({ title: "Watchlist", mode: opts.mode, body });
}

/* ------------------------------------------------------------------ */
/* Error + 404 pages                                                   */
/* ------------------------------------------------------------------ */

export interface ErrorOpts {
  mode: PageMode;
  title: string;
  message: string;
  guidance?: string[];
  statusLabel?: string;
}

export function renderErrorPage(opts: ErrorOpts): string {
  const guidance =
    opts.guidance && opts.guidance.length > 0
      ? `<ul>${opts.guidance.map((g) => `<li>${escapeHtml(g)}</li>`).join("\n")}</ul>`
      : "";
  const body = `
<section class="card" aria-label="Error">
  <h1 style="margin-top:0">${escapeHtml(opts.title)}</h1>
  <div class="error-box"><p style="margin:0">${escapeHtml(opts.message)}</p></div>
  ${guidance}
  <h2>Try again</h2>
  <form class="analyze" method="post" action="/analyze" data-loading="Agent is gathering data…">
    <label class="field">Token address or ticker
      <input class="mono-input" type="text" name="token" required autocomplete="off" spellcheck="false" placeholder="Solana mint address or ticker like BONK">
    </label>
    <label class="field">Your wallet <span class="hint">(optional)</span>
      <input class="mono-input" type="text" name="wallet" autocomplete="off" spellcheck="false">
    </label>
    <div><button class="btn" type="submit">Analyze token →</button></div>
  </form>
  <div class="demo-links">
    <span class="muted small" style="align-self:center">Or try a demo token:</span>
    <a href="/analyze?token=${escapeAttr(WSOL_ADDRESS)}">Wrapped SOL</a>
    <a href="/analyze?token=BONK">BONK</a>
    <a href="/analyze?token=JUP">JUP</a>
  </div>
  <p><a href="/">← Back home</a></p>
</section>`;
  return layout({ title: opts.title, mode: opts.mode, body });
}

export function renderNotFoundPage(mode: PageMode): string {
  const body = `
<section class="card" aria-label="Not found">
  <h1 style="margin-top:0">404 — page not found</h1>
  <p class="muted">That page (or memo) does not exist here. Memos live at <span class="mono">/memo/&lt;id&gt;</span> — check the link, or run a fresh analysis.</p>
  <p><a class="btn" href="/">Analyze a token →</a> <a class="btn secondary" href="/watchlist">Open watchlist</a></p>
</section>`;
  return layout({ title: "Not found", mode, body });
}
