/**
 * HTTP server for the Solana Token Due-Diligence Agent.
 * Zero runtime dependencies — node:http only.
 *
 * Routes:
 *   GET  /                        landing (hero, analyze form, recent memos, watchlist teaser)
 *   GET  /analyze?token=&wallet=  run analysis, 303 → /memo/:id
 *   POST /analyze                 same, urlencoded form
 *   GET  /memo/:id                shareable memo page
 *   GET  /api/memo/:id            memo JSON (for judges/agents)
 *   GET  /watchlist               watchlist + alerts
 *   POST /watchlist               add entry
 *   POST /watchlist/:id/check     run checkWatch now
 *   POST /watchlist/:id/delete    remove entry
 *   GET  /healthz                 "ok" + data mode
 *   GET  /styles.css, /app.js     static assets from public/
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { config } from "./config.js";
import { fetchTokenBundle, getDataMode, resolveToken } from "./coingecko.js";
import { buildMemo } from "./memo.js";
import {
  addWatch,
  getMemo,
  getWatch,
  listMemos,
  listWatches,
  removeWatch,
  saveMemo,
  updateWatch,
} from "./store.js";
import { checkWatch, startWatcher } from "./watch.js";
import type { WatchAlert } from "./types.js";
import {
  renderErrorPage,
  renderLanding,
  renderMemoPage,
  renderNotFoundPage,
  renderWatchlistPage,
  type PageMode,
} from "./render.js";

const MAX_BODY_BYTES = 64 * 1024;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/* ------------------------------------------------------------------ */
/* Response helpers                                                    */
/* ------------------------------------------------------------------ */

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(html);
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(value, null, 2));
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

function redirect303(res: ServerResponse, location: string): void {
  res.writeHead(303, { location });
  res.end();
}

function pageMode(): PageMode {
  try {
    return getDataMode();
  } catch {
    return config.fixtureMode ? "fixture" : "live";
  }
}

/* ------------------------------------------------------------------ */
/* Request parsing                                                     */
/* ------------------------------------------------------------------ */

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function parseForm(req: IncomingMessage): Promise<URLSearchParams> {
  const raw = await readBody(req);
  return new URLSearchParams(raw);
}

function formValue(params: URLSearchParams, ...names: string[]): string {
  for (const name of names) {
    const v = params.get(name);
    if (v !== null && v.trim() !== "") return v.trim();
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* Route handlers                                                      */
/* ------------------------------------------------------------------ */

function handleLanding(res: ServerResponse): void {
  let recentMemos: ReturnType<typeof listMemos> = [];
  let watches: ReturnType<typeof listWatches> = [];
  try {
    recentMemos = listMemos(6);
  } catch (err) {
    console.error("[server] listMemos failed:", err);
  }
  try {
    watches = listWatches();
  } catch (err) {
    console.error("[server] listWatches failed:", err);
  }
  sendHtml(res, 200, renderLanding({ mode: pageMode(), recentMemos, watches }));
}

async function handleAnalyze(res: ServerResponse, tokenInput: string, walletInput: string): Promise<void> {
  const mode = pageMode();
  const token = tokenInput.trim();
  const wallet = walletInput.trim();

  if (!token) {
    sendHtml(
      res,
      400,
      renderErrorPage({
        mode,
        title: "No token given",
        message: "Paste a Solana token mint address — or type a ticker like BONK — and the agent will do the rest.",
        guidance: [
          "A Solana mint address is a base58 string of 32–44 characters (it never contains 0, O, I or l).",
          "Tickers work too: try BONK, JUP, or the wrapped-SOL demo link below.",
          "The wallet field is optional and only adds a personal exposure overlay.",
        ],
      }),
    );
    return;
  }

  if (wallet && !SOLANA_ADDRESS_RE.test(wallet)) {
    sendHtml(
      res,
      400,
      renderErrorPage({
        mode,
        title: "That wallet address doesn't look right",
        message: "The wallet you entered is not a valid Solana address, so the exposure overlay can't be computed. Check it and try again — or leave the wallet blank to run the token-only memo.",
        guidance: [
          "Solana wallet addresses are base58 strings of 32–44 characters.",
          "Copy the address straight from your wallet app to avoid typos.",
          "The agent only reads public balances — it never asks you to sign or connect.",
        ],
      }),
    );
    return;
  }

  let resolved: Awaited<ReturnType<typeof resolveToken>>;
  try {
    resolved = await resolveToken(token);
  } catch (err) {
    console.error("[server] resolveToken failed:", err);
    sendHtml(
      res,
      502,
      renderErrorPage({
        mode,
        title: "The agent hit a snag resolving that token",
        message: "Something went wrong while looking the token up. This is usually transient — wait a moment and try again.",
        guidance: [
          "Double-check the address or ticker spelling.",
          "If you used a ticker, try pasting the full mint address instead.",
        ],
      }),
    );
    return;
  }

  if (!resolved) {
    sendHtml(
      res,
      404,
      renderErrorPage({
        mode,
        title: "Token not found",
        message: `The agent couldn't resolve “${token.slice(0, 80)}” to a Solana token. It may be a typo, a token from another chain, or a ticker with no Solana match.`,
        guidance: [
          "Paste the full Solana mint address if you have it — that's unambiguous.",
          "Check you're not pasting an Ethereum/BSC (0x…) address; this agent is Solana-only.",
          "For tickers, use the exact symbol (e.g. BONK, JUP, WIF).",
          "Brand-new tokens may not be indexed yet — try again in a few minutes.",
        ],
      }),
    );
    return;
  }

  try {
    // Pass the user's original input so ticker provenance (resolvedVia/tickerQuery)
    // is preserved in the bundle; fetchTokenBundle accepts address-or-ticker.
    const bundle = await fetchTokenBundle(token, wallet || null);
    const memo = buildMemo(bundle);
    saveMemo(memo);
    redirect303(res, `/memo/${encodeURIComponent(memo.id)}`);
  } catch (err) {
    console.error("[server] analyze failed:", err);
    sendHtml(
      res,
      502,
      renderErrorPage({
        mode,
        title: "Analysis failed",
        message: "The agent couldn't finish gathering data for that token. No memo was saved. Please try again — if it keeps failing, the token may have no indexed pools yet.",
        guidance: [
          "Retry in a moment; upstream rate limits are transient.",
          "Try one of the demo tokens below to confirm the agent itself is healthy.",
        ],
      }),
    );
  }
}

function handleMemoPage(res: ServerResponse, id: string): void {
  const memo = getMemo(id);
  if (!memo) {
    sendHtml(res, 404, renderNotFoundPage(pageMode()));
    return;
  }
  sendHtml(res, 200, renderMemoPage(memo));
}

function handleMemoApi(res: ServerResponse, id: string): void {
  const memo = getMemo(id);
  if (!memo) {
    sendJson(res, 404, { error: "memo not found", id });
    return;
  }
  sendJson(res, 200, memo);
}

function handleWatchlistPage(res: ServerResponse, url: URL): void {
  let entries: ReturnType<typeof listWatches> = [];
  try {
    entries = listWatches();
  } catch (err) {
    console.error("[server] listWatches failed:", err);
  }
  const flash = url.searchParams.get("flash");
  sendHtml(res, 200, renderWatchlistPage({ mode: pageMode(), entries, flash }));
}

async function handleWatchlistAdd(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const form = await parseForm(req);
  const tokenAddress = formValue(form, "tokenAddress", "token");
  const wallet = formValue(form, "wallet");
  const label = formValue(form, "label");

  if (!tokenAddress) {
    sendHtml(
      res,
      400,
      renderErrorPage({
        mode: pageMode(),
        title: "No token address given",
        message: "The watchlist needs a Solana token mint address. Analyze the token first, then use “Add to watchlist” on its memo — the address is prefilled there.",
        guidance: ["Watchlist entries use mint addresses, not tickers, so change detection always tracks the exact token."],
      }),
    );
    return;
  }
  if (!SOLANA_ADDRESS_RE.test(tokenAddress)) {
    sendHtml(
      res,
      400,
      renderErrorPage({
        mode: pageMode(),
        title: "That doesn't look like a Solana mint address",
        message: "Watchlist entries need a base58 mint address (32–44 characters). If you only have a ticker, run an analysis first — the memo page prefills the resolved address.",
      }),
    );
    return;
  }
  if (wallet && !SOLANA_ADDRESS_RE.test(wallet)) {
    sendHtml(
      res,
      400,
      renderErrorPage({
        mode: pageMode(),
        title: "That wallet address doesn't look right",
        message: "The optional wallet must be a valid Solana address (base58, 32–44 characters), or left blank.",
      }),
    );
    return;
  }

  try {
    addWatch({
      tokenAddress,
      ...(wallet ? { wallet } : {}),
      ...(label ? { label } : {}),
    });
    redirect303(res, `/watchlist?flash=${encodeURIComponent("Token added to your watchlist. Run “Check now” to take its first snapshot.")}`);
  } catch (err) {
    console.error("[server] addWatch failed:", err);
    sendHtml(
      res,
      500,
      renderErrorPage({
        mode: pageMode(),
        title: "Couldn't add that watch",
        message: "Saving the watchlist entry failed. Please try again.",
      }),
    );
  }
}

async function handleWatchlistCheck(res: ServerResponse, id: string): Promise<void> {
  const entry = getWatch(id);
  if (!entry) {
    sendHtml(res, 404, renderNotFoundPage(pageMode()));
    return;
  }
  try {
    const newAlerts = await checkWatch(entry);
    // checkWatch may or may not persist its own results. Re-read the entry and
    // merge any returned alerts that aren't stored yet (dedupe by id), so the
    // outcome is correct either way.
    const fresh = getWatch(id) ?? entry;
    const knownIds = new Set(fresh.alerts.map((a: WatchAlert) => a.id));
    const missing = (newAlerts ?? []).filter((a: WatchAlert) => a && !knownIds.has(a.id));
    if (missing.length > 0) {
      fresh.alerts = [...fresh.alerts, ...missing];
      fresh.lastCheckedAt = new Date().toISOString();
      updateWatch(fresh);
    }
    const count = missing.length > 0 ? missing.length : (newAlerts?.length ?? 0);
    const flash =
      count > 0
        ? `Check complete — ${count} new alert${count === 1 ? "" : "s"} recorded below.`
        : "Check complete — no material changes detected since the last snapshot.";
    redirect303(res, `/watchlist?flash=${encodeURIComponent(flash)}#watch-${encodeURIComponent(id)}`);
  } catch (err) {
    console.error("[server] checkWatch failed:", err);
    redirect303(
      res,
      `/watchlist?flash=${encodeURIComponent("That check failed — upstream data may be unavailable right now. The previous snapshot is unchanged.")}`,
    );
  }
}

function handleWatchlistDelete(res: ServerResponse, id: string): void {
  let removed = false;
  try {
    removed = removeWatch(id);
  } catch (err) {
    console.error("[server] removeWatch failed:", err);
  }
  const flash = removed ? "Watch removed." : "That watch was already gone.";
  redirect303(res, `/watchlist?flash=${encodeURIComponent(flash)}`);
}

async function handleStatic(res: ServerResponse, pathname: string): Promise<void> {
  const file = pathname === "/styles.css" ? "styles.css" : "app.js";
  const contentType = file.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
  try {
    const body = await readFile(join(config.publicDir, file));
    res.writeHead(200, {
      "content-type": contentType,
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  } catch (err) {
    console.error(`[server] static file ${file} failed:`, err);
    sendText(res, 404, "not found");
  }
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const pathname = url.pathname;
  const method = (req.method ?? "GET").toUpperCase();

  // Static assets
  if (method === "GET" && (pathname === "/styles.css" || pathname === "/app.js")) {
    await handleStatic(res, pathname);
    return;
  }

  if (method === "GET" && pathname === "/healthz") {
    sendText(res, 200, `ok\nmode: ${pageMode()}\n`);
    return;
  }

  if (method === "GET" && pathname === "/") {
    handleLanding(res);
    return;
  }

  if (pathname === "/analyze") {
    if (method === "GET") {
      await handleAnalyze(res, url.searchParams.get("token") ?? "", url.searchParams.get("wallet") ?? "");
      return;
    }
    if (method === "POST") {
      const form = await parseForm(req);
      await handleAnalyze(res, formValue(form, "token", "tokenAddress"), formValue(form, "wallet"));
      return;
    }
  }

  const memoMatch = pathname.match(/^\/memo\/([^/]+)$/);
  if (method === "GET" && memoMatch) {
    handleMemoPage(res, decodeURIComponent(memoMatch[1]));
    return;
  }

  const apiMemoMatch = pathname.match(/^\/api\/memo\/([^/]+)$/);
  if (method === "GET" && apiMemoMatch) {
    handleMemoApi(res, decodeURIComponent(apiMemoMatch[1]));
    return;
  }

  if (pathname === "/watchlist") {
    if (method === "GET") {
      handleWatchlistPage(res, url);
      return;
    }
    if (method === "POST") {
      await handleWatchlistAdd(req, res);
      return;
    }
  }

  const watchCheckMatch = pathname.match(/^\/watchlist\/([^/]+)\/check$/);
  if (method === "POST" && watchCheckMatch) {
    await handleWatchlistCheck(res, decodeURIComponent(watchCheckMatch[1]));
    return;
  }

  const watchDeleteMatch = pathname.match(/^\/watchlist\/([^/]+)\/delete$/);
  if (method === "POST" && watchDeleteMatch) {
    handleWatchlistDelete(res, decodeURIComponent(watchDeleteMatch[1]));
    return;
  }

  // Known path, wrong method → 405 with a friendly page; anything else → 404.
  const knownPath =
    pathname === "/" ||
    pathname === "/analyze" ||
    pathname === "/watchlist" ||
    pathname === "/healthz" ||
    memoMatch !== null ||
    apiMemoMatch !== null ||
    watchCheckMatch !== null ||
    watchDeleteMatch !== null;
  if (knownPath) {
    sendHtml(
      res,
      405,
      renderErrorPage({
        mode: pageMode(),
        title: "Method not allowed",
        message: "That action isn't available with this request method. Head back and use the buttons and forms on the page.",
      }),
    );
    return;
  }
  sendHtml(res, 404, renderNotFoundPage(pageMode()));
}

export function createAppServer(): Server {
  return createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      // Never crash on a bad request: log, then fail the single response.
      console.error("[server] unhandled request error:", err);
      try {
        if (!res.headersSent) {
          sendHtml(
            res,
            500,
            renderErrorPage({
              mode: pageMode(),
              title: "Something went wrong",
              message: "The server hit an unexpected error handling that request. It's still running — please try again.",
            }),
          );
        } else {
          res.end();
        }
      } catch {
        try {
          res.destroy();
        } catch {
          /* socket already gone */
        }
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/* Boot (only when executed directly)                                  */
/* ------------------------------------------------------------------ */

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const server = createAppServer();

  try {
    startWatcher();
  } catch (err) {
    console.error("[server] watcher failed to start (server continues without it):", err);
  }

  server.on("error", (err) => {
    console.error("[server] server error:", err);
  });

  server.listen(config.port, () => {
    console.log(
      `[server] Solana Token DD Agent listening on http://localhost:${config.port} (mode: ${pageMode()})`,
    );
  });

  const shutdown = (signal: string): void => {
    console.log(`[server] ${signal} received — shutting down gracefully`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
