/**
 * CoinGecko data layer for the Solana Token Due-Diligence Agent.
 *
 * GROUNDING RULE: every figure in a TokenBundle comes from an API response
 * (live) or a recorded fixture file, retained verbatim in `source.raw`.
 * Missing data degrades to `value: null` + `mode: "unavailable"` per block;
 * this module never invents numbers and never throws out of
 * `fetchTokenBundle`.
 *
 * Endpoint response shapes were verified against the official CoinGecko
 * docs (docs.coingecko.com): token info / token data nest fields under
 * `data.attributes` with pools in `included`; OHLCV is
 * `data.attributes.ohlcv_list` of [t,o,h,l,c,v] arrays; top holders is
 * `data.attributes.holders[]`; wallet balances is
 * `data.attributes.{total_value_usd,balances[]}`; wallet PnL is
 * `data.attributes.{total_*,token_stats[]}`; simple token price is
 * `data.attributes.token_prices{<address>: "<usd>"}`. All parsers below
 * still read defensively (alternate nesting / field spellings) so a shape
 * drift degrades to nulls instead of crashing.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { config } from "./config.js";
import {
  unavailable,
  type Comparable,
  type ComparablesData,
  type HoldersData,
  type OhlcvPoint,
  type PoolSummary,
  type Sourced,
  type SourceRef,
  type TokenBundle,
  type TokenInfo,
  type TokenMarket,
  type TokenPrice,
  type WalletExposure,
} from "./types.js";

/* ------------------------------ helpers ------------------------------ */

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function obj(v: unknown): Obj | null {
  return isObj(v) ? v : null;
}

/** CoinGecko sends most numerics as strings; accept both, else null. */
function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number(v.trim());
    return v.trim() !== "" && Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function strArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.trim() !== "");
}

/** Solana base58 address: 32-44 chars, alphabet excludes 0, O, I, l. */
export function isSolanaAddress(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

/**
 * Mint/freeze authority fields in token info are strings in the docs
 * example ("no"). Interpret defensively:
 *  - boolean            -> itself
 *  - "no"/"none"/"revoked"/"disabled"/"false" -> false (not live)
 *  - "yes"/"true"/"enabled"                   -> true (live)
 *  - a base58 address                         -> true (authority set)
 *  - anything else / missing                  -> null (unknown)
 */
function authorityLive(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (s === "") return null;
  if (["no", "none", "revoked", "disabled", "false", "null"].includes(s)) return false;
  if (["yes", "true", "enabled"].includes(s)) return true;
  if (isSolanaAddress(v.trim())) return true;
  return null;
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Fixture file names are built from API/user strings — keep them path-safe. */
function safeSlug(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, "-");
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function baseUrl(): string {
  return config.apiKey ? config.proBase : config.publicBase;
}

export function getDataMode(): "live" | "fixture" {
  return config.fixtureMode ? "fixture" : "live";
}

/* --------------------------- fetch plumbing --------------------------- */

interface FetchOutcome {
  ok: boolean;
  json: unknown | null;
  source: SourceRef;
}

const cache = new Map<string, { expiresAt: number; outcome: FetchOutcome }>();

const FIXTURE_MISSING_NOTE =
  "fixture mode: no recorded sample for this address — add a CoinGecko API key for live data";

/**
 * One GET, either from a fixture file (fixture mode) or live (pro/public
 * base, key in header, never in URL). Returns a Sourced-ready outcome;
 * HTTP/network/fixture failures come back as mode "unavailable" with the
 * status in the note and the error body retained in `raw`.
 */
async function fetchJson(
  endpoint: string,
  path: string,
  fixtureSlug: string,
  opts: { analystOnly?: boolean } = {},
): Promise<FetchOutcome> {
  const url = `${baseUrl()}${path}`;

  if (config.fixtureMode) {
    const file = join(config.fixturesDir, `${safeSlug(fixtureSlug)}.json`);
    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
      if (!isObj(parsed) || !("response" in parsed)) {
        return {
          ok: false,
          json: null,
          source: {
            endpoint,
            url,
            fetchedAt: new Date().toISOString(),
            mode: "unavailable",
            note: `fixture file ${safeSlug(fixtureSlug)}.json is malformed (expected { recordedAt, note, response })`,
          },
        };
      }
      return {
        ok: true,
        json: parsed.response,
        source: {
          endpoint,
          url,
          fetchedAt: str(parsed.recordedAt) ?? new Date().toISOString(),
          mode: "fixture",
          note: str(parsed.note) ?? "fixture",
          raw: parsed.response,
        },
      };
    } catch {
      return {
        ok: false,
        json: null,
        source: { endpoint, url, fetchedAt: new Date().toISOString(), mode: "unavailable", note: FIXTURE_MISSING_NOTE },
      };
    }
  }

  const hit = cache.get(url);
  if (hit && hit.expiresAt > Date.now()) return hit.outcome;

  await sleep(150); // sequential, rate-limit polite
  let outcome: FetchOutcome;
  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (config.apiKey) headers["x-cg-pro-api-key"] = config.apiKey;
    const res = await fetch(url, { headers });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text.slice(0, 2000);
    }
    const fetchedAt = new Date().toISOString();
    if (!res.ok) {
      const note =
        opts.analystOnly && (res.status === 401 || res.status === 403)
          ? `requires Analyst plan or higher (HTTP ${res.status})`
          : `HTTP ${res.status}`;
      outcome = { ok: false, json: null, source: { endpoint, url, fetchedAt, mode: "unavailable", note, raw: json } };
    } else {
      outcome = { ok: true, json, source: { endpoint, url, fetchedAt, mode: "live", raw: json } };
      cache.set(url, { expiresAt: Date.now() + config.cacheTtlMs, outcome });
    }
  } catch (err) {
    outcome = {
      ok: false,
      json: null,
      source: {
        endpoint,
        url,
        fetchedAt: new Date().toISOString(),
        mode: "unavailable",
        note: `network error: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
  return outcome;
}

/** Turn a fetch outcome + parser into a Sourced<T>; empty parse = unavailable. */
function sourcedFrom<T>(outcome: FetchOutcome, parse: (json: unknown) => T | null, emptyNote: string): Sourced<T> {
  if (!outcome.ok || outcome.json === null) return { value: null, source: outcome.source };
  let value: T | null = null;
  try {
    value = parse(outcome.json);
  } catch {
    value = null;
  }
  if (value === null) {
    return { value: null, source: { ...outcome.source, mode: "unavailable", note: emptyNote } };
  }
  return { value, source: outcome.source };
}

async function safeBlock<T>(endpoint: string, url: string, fn: () => Promise<Sourced<T>>): Promise<Sourced<T>> {
  try {
    return await fn();
  } catch (err) {
    return unavailable<T>(endpoint, url, `unexpected error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ------------------------------ endpoints ------------------------------ */

const EP_PRICE = "/onchain/simple/networks/solana/token_price/{address}";
const EP_INFO = "/onchain/networks/solana/tokens/{address}/info";
const EP_MARKET = "/onchain/networks/solana/tokens/{address}";
const EP_OHLCV = "/onchain/networks/solana/pools/{pool}/ohlcv/hour";
const EP_HOLDERS = "/onchain/networks/solana/tokens/{address}/top_holders";
const EP_BALANCES = "/onchain/wallets/{wallet}/balances";
const EP_PNL = "/onchain/wallets/{wallet}/pnl";
const EP_SEARCH = "/search";
const EP_ONCHAIN_SEARCH = "/onchain/search/pools";
const EP_COIN = "/coins/{id}";
const EP_CATEGORIES = "/coins/categories";
const EP_MARKETS = "/coins/markets";

const coinPath = (id: string): string =>
  `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`;

/* ------------------------------- parsers ------------------------------- */

function dataAttrs(json: unknown): Obj | null {
  const root = obj(json);
  const data = obj(root?.data);
  return obj(data?.attributes) ?? data ?? root;
}

function mapValue(map: unknown, address: string): unknown {
  const m = obj(map);
  if (!m) return null;
  if (address in m) return m[address];
  const keys = Object.keys(m);
  return keys.length === 1 ? m[keys[0] as string] : null;
}

function parseTokenPrice(json: unknown, address: string): TokenPrice | null {
  const attrs = dataAttrs(json);
  if (!attrs) return null;
  const priceUsd = num(mapValue(attrs.token_prices, address)) ?? num(attrs.price_usd);
  const change24hPct =
    num(mapValue(attrs.h24_price_change_percentage, address)) ??
    num(mapValue(attrs.price_change_percentage_24h, address)) ??
    num(mapValue(attrs.h24_price_change_pct, address));
  if (priceUsd === null && change24hPct === null) return null;
  return { priceUsd, change24hPct };
}

function parseTokenInfo(json: unknown): TokenInfo | null {
  const attrs = dataAttrs(json);
  if (!attrs) return null;
  const image = obj(attrs.image);
  const holders = obj(attrs.holders);
  const info: TokenInfo = {
    name: str(attrs.name),
    symbol: str(attrs.symbol),
    imageUrl: str(attrs.image_url) ?? str(image?.large) ?? str(image?.small) ?? str(image?.thumb),
    gtScore: num(attrs.gt_score),
    mintAuthorityLive:
      typeof attrs.mint_authority_live === "boolean" ? attrs.mint_authority_live : authorityLive(attrs.mint_authority),
    freezeAuthorityLive:
      typeof attrs.freeze_authority_live === "boolean"
        ? attrs.freeze_authority_live
        : authorityLive(attrs.freeze_authority),
    holderCount: num(holders?.count) ?? num(attrs.holder_count) ?? num(attrs.holders_count),
    description: str(attrs.description),
    websites: strArr(attrs.websites),
  };
  const empty =
    info.name === null &&
    info.symbol === null &&
    info.gtScore === null &&
    info.holderCount === null &&
    info.description === null &&
    info.websites.length === 0;
  return empty ? null : info;
}

function extractCoinId(json: unknown): string | null {
  const attrs = dataAttrs(json);
  return str(attrs?.coingecko_coin_id) ?? str(obj(json)?.coingecko_coin_id);
}

function stripNetworkPrefix(id: string | null): string | null {
  if (!id) return null;
  const i = id.indexOf("_");
  return i >= 0 ? id.slice(i + 1) : id;
}

function parsePool(item: unknown): PoolSummary | null {
  const pool = obj(item);
  const attrs = obj(pool?.attributes);
  if (!pool || !attrs) return null;
  const address = str(attrs.address) ?? stripNetworkPrefix(str(pool.id));
  if (!address) return null;
  const dex = obj(obj(pool.relationships)?.dex);
  const dexData = obj(dex?.data);
  const tx24 = obj(obj(attrs.transactions)?.h24);
  const vol = obj(attrs.volume_usd);
  return {
    address,
    name: str(attrs.name),
    dexId: str(dexData?.id),
    baseTokenPriceUsd: num(attrs.base_token_price_usd) ?? num(attrs.token_price_usd),
    reserveUsd: num(attrs.reserve_in_usd),
    volume24hUsd: num(vol?.h24) ?? num(attrs.volume_usd),
    poolCreatedAt: str(attrs.pool_created_at),
    transactions24h: tx24 ? { buys: num(tx24.buys), sells: num(tx24.sells) } : null,
  };
}

function parseTokenMarket(json: unknown): TokenMarket | null {
  const root = obj(json);
  const data = obj(root?.data);
  const attrs = obj(data?.attributes) ?? dataAttrs(json);
  if (!attrs) return null;

  const included = Array.isArray(root?.included) ? root.included : [];
  const poolItems = included.filter((it) => obj(it)?.type === "pool");
  // Order pools as the API's relationships.top_pools lists them.
  const topPoolIds = (() => {
    const rel = obj(obj(data?.relationships)?.top_pools);
    const list = Array.isArray(rel?.data) ? rel.data : [];
    return list.map((d) => str(obj(d)?.id)).filter((x): x is string => x !== null);
  })();
  const ordered = [...poolItems].sort((a, b) => {
    const ia = topPoolIds.indexOf(str(obj(a)?.id) ?? "");
    const ib = topPoolIds.indexOf(str(obj(b)?.id) ?? "");
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });
  const topPools = ordered.map(parsePool).filter((p): p is PoolSummary => p !== null);

  const firstPoolAttrs = obj(obj(ordered[0])?.attributes);
  const priceChange24hPct =
    num(obj(attrs.price_change_percentage)?.h24) ?? num(obj(firstPoolAttrs?.price_change_percentage)?.h24);
  const vol = obj(attrs.volume_usd);

  const market: TokenMarket = {
    priceUsd: num(attrs.price_usd),
    fdvUsd: num(attrs.fdv_usd),
    marketCapUsd: num(attrs.market_cap_usd),
    totalReserveUsd: num(attrs.total_reserve_in_usd),
    volume24hUsd: num(vol?.h24) ?? num(attrs.volume_usd),
    priceChange24hPct,
    topPools,
  };
  const empty =
    market.priceUsd === null &&
    market.fdvUsd === null &&
    market.marketCapUsd === null &&
    market.totalReserveUsd === null &&
    topPools.length === 0;
  return empty ? null : market;
}

function parseOhlcv(json: unknown): OhlcvPoint[] | null {
  const attrs = dataAttrs(json);
  const list = attrs?.ohlcv_list ?? obj(json)?.ohlcv_list;
  if (!Array.isArray(list)) return null;
  const points: OhlcvPoint[] = [];
  for (const entry of list) {
    if (!Array.isArray(entry) || entry.length < 5) continue;
    const t = num(entry[0]);
    const open = num(entry[1]);
    const high = num(entry[2]);
    const low = num(entry[3]);
    const close = num(entry[4]);
    if (t === null || open === null || high === null || low === null || close === null) continue;
    points.push({ t, open, high, low, close, volumeUsd: num(entry[5]) });
  }
  if (points.length === 0) return null;
  points.sort((a, b) => a.t - b.t);
  return points;
}

function parseHolders(json: unknown): HoldersData | null {
  const attrs = dataAttrs(json);
  const data = obj(obj(json)?.data);
  const raw =
    attrs?.holders ?? data?.holders ?? obj(json)?.holders ?? obj(json)?.top_holders ?? (Array.isArray(data) ? data : null);
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const topHolders = raw
    .map((h) => {
      const holder = obj(h);
      const address = str(holder?.address);
      if (!address) return null;
      const amountRaw = holder?.amount;
      return {
        address,
        percentage: num(holder?.percentage),
        amount: typeof amountRaw === "string" ? amountRaw : typeof amountRaw === "number" ? String(amountRaw) : null,
      };
    })
    .filter((h): h is NonNullable<typeof h> => h !== null);
  if (topHolders.length === 0) return null;
  const pcts = topHolders.map((h) => h.percentage).filter((p): p is number => p !== null);
  return {
    topHolders,
    // Our computation (labeled as such in the type): sum of returned percentages.
    topNSharePct: pcts.length > 0 ? Number(pcts.reduce((a, b) => a + b, 0).toFixed(4)) : null,
    holderCount: num(attrs?.holders_count) ?? num(attrs?.holder_count) ?? num(attrs?.total_holders) ?? num(attrs?.count),
  };
}

/* ----------------------------- comparables ----------------------------- */

interface CategoryRef {
  id: string;
  name: string;
}

function parseCategoriesList(json: unknown): CategoryRef[] {
  if (!Array.isArray(json)) return [];
  return json
    .map((c) => {
      const cat = obj(c);
      const id = str(cat?.id);
      const name = str(cat?.name);
      return id && name ? { id, name } : null;
    })
    .filter((c): c is CategoryRef => c !== null);
}

/**
 * Map the coin's categories (names from /coins/{id}) to a category id via
 * /coins/categories, preferring thematic categories over chain-ecosystem /
 * portfolio / index buckets. Mirrors the recorder script — keep in sync.
 */
function pickCategory(coinJson: unknown, categories: CategoryRef[]): CategoryRef | null {
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const raw = obj(coinJson)?.categories;
  if (!Array.isArray(raw)) return null;
  const mappable: CategoryRef[] = [];
  for (const entry of raw) {
    let hit: CategoryRef | null = null;
    if (typeof entry === "string") {
      hit = byName.get(entry.toLowerCase()) ?? byId.get(entry) ?? null;
    } else if (isObj(entry)) {
      hit = byId.get(str(entry.id) ?? "") ?? byName.get((str(entry.name) ?? "").toLowerCase()) ?? null;
    }
    if (hit && !mappable.some((c) => c.id === hit.id)) mappable.push(hit);
  }
  const thematic = mappable.find((c) => !/ecosystem|portfolio|index|holdings/i.test(`${c.id} ${c.name}`));
  return thematic ?? mappable[0] ?? null;
}

function parseMarkets(json: unknown, excludeCoinId: string): Comparable[] {
  if (!Array.isArray(json)) return [];
  return json
    .map((c) => {
      const coin = obj(c);
      const id = str(coin?.id);
      if (!id || id === excludeCoinId) return null;
      return {
        id,
        symbol: str(coin?.symbol),
        name: str(coin?.name),
        priceUsd: num(coin?.current_price),
        marketCapUsd: num(coin?.market_cap),
        change24hPct: num(coin?.price_change_percentage_24h),
      };
    })
    .filter((c): c is Comparable => c !== null)
    .slice(0, 8);
}

async function fetchComparables(coinId: string | null): Promise<Sourced<ComparablesData>> {
  if (!coinId) {
    return unavailable<ComparablesData>(
      EP_MARKETS,
      `${baseUrl()}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=8`,
      "no CoinGecko coin id known for this token (not returned by search or token info); category comparables unavailable",
    );
  }
  const coinOutcome = await fetchJson(EP_COIN, coinPath(coinId), `coin--${slugify(coinId)}`);
  if (!coinOutcome.ok) {
    return {
      value: null,
      source: { ...coinOutcome.source, note: `${coinOutcome.source.note ?? "coin detail unavailable"} (coin detail needed to resolve category)` },
    };
  }
  const catOutcome = await fetchJson(EP_CATEGORIES, "/coins/categories", "categories");
  if (!catOutcome.ok) return { value: null, source: catOutcome.source };

  const picked = pickCategory(coinOutcome.json, parseCategoriesList(catOutcome.json));
  if (!picked) {
    return {
      value: null,
      source: {
        endpoint: EP_CATEGORIES,
        url: catOutcome.source.url,
        fetchedAt: catOutcome.source.fetchedAt,
        mode: "unavailable",
        note: "token categories did not match any CoinGecko category id; comparables unavailable",
        raw: { coin: coinOutcome.json, categories: catOutcome.json },
      },
    };
  }

  const marketsPath = `/coins/markets?vs_currency=usd&category=${encodeURIComponent(picked.id)}&order=market_cap_desc&per_page=8&page=1&sparkline=false`;
  const marketsOutcome = await fetchJson(EP_MARKETS, marketsPath, `markets--${slugify(picked.id)}`);
  if (!marketsOutcome.ok) return { value: null, source: marketsOutcome.source };

  const coins = parseMarkets(marketsOutcome.json, coinId);
  const compositeRaw = { coin: coinOutcome.json, categories: catOutcome.json, markets: marketsOutcome.json };
  if (coins.length === 0) {
    return {
      value: null,
      source: {
        ...marketsOutcome.source,
        mode: "unavailable",
        note: `category "${picked.name}" markets returned no comparable coins`,
        raw: compositeRaw,
      },
    };
  }
  return {
    value: { categoryId: picked.id, categoryName: picked.name, coins },
    source: {
      ...marketsOutcome.source,
      note: `category "${picked.name}" resolved via /coins/{id} categories + /coins/categories; the token itself is excluded; raw contains the coin, categories and markets responses`,
      raw: compositeRaw,
    },
  };
}

/* ------------------------------- wallet ------------------------------- */

interface WalletBalanceRow {
  address: string;
  symbol: string | null;
  coinId: string | null;
  valueUsd: number | null;
  amount: string | null;
}

/** Exact decimal string for balance_raw / 10^decimals (docs-suggested fallback). */
function amountFromRaw(raw: unknown, decimals: unknown): string | null {
  const rawStr = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : null;
  const dec = num(decimals);
  if (!rawStr || dec === null || !/^-?\d+$/.test(rawStr)) return null;
  const neg = rawStr.startsWith("-");
  const digits = (neg ? rawStr.slice(1) : rawStr).padStart(dec + 1, "0");
  const whole = dec > 0 ? digits.slice(0, digits.length - dec) : digits;
  const frac = dec > 0 ? digits.slice(digits.length - dec).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

function parseWalletBalances(json: unknown): { totalUsd: number | null; rows: WalletBalanceRow[] } | null {
  const attrs = dataAttrs(json);
  const raw = attrs?.balances ?? obj(json)?.balances;
  if (!Array.isArray(raw)) return null;
  const rows: WalletBalanceRow[] = [];
  for (const b of raw) {
    const row = obj(b);
    const address = str(row?.address);
    if (!address) continue;
    const balance = str(row?.balance);
    rows.push({
      address,
      symbol: str(row?.symbol),
      coinId: str(row?.coingecko_coin_id),
      valueUsd: num(row?.value_usd),
      amount: balance ?? amountFromRaw(row?.balance_raw, row?.decimals),
    });
  }
  return { totalUsd: num(attrs?.total_value_usd), rows };
}

function parseWalletPnlForToken(
  json: unknown,
  address: string,
): { realizedUsd: number | null; unrealizedUsd: number | null } | null {
  const attrs = dataAttrs(json);
  const stats = attrs?.token_stats ?? obj(json)?.token_stats;
  if (!Array.isArray(stats)) return null;
  for (const s of stats) {
    const stat = obj(s);
    if (str(stat?.address) === address) {
      return { realizedUsd: num(stat?.realized_pnl_usd), unrealizedUsd: num(stat?.unrealized_pnl_usd) };
    }
  }
  return null;
}

async function fetchWalletExposure(
  address: string,
  wallet: string,
  comparables: Sourced<ComparablesData>,
): Promise<Sourced<WalletExposure>> {
  const balancesPath = `/onchain/wallets/${encodeURIComponent(wallet)}/balances?networks=solana`;
  if (!isSolanaAddress(wallet)) {
    return unavailable<WalletExposure>(EP_BALANCES, `${baseUrl()}${balancesPath}`, "wallet address is not a valid Solana base58 address");
  }
  const balancesOutcome = await fetchJson(EP_BALANCES, balancesPath, `wallet-balances--${wallet}`, { analystOnly: true });
  if (!balancesOutcome.ok) return { value: null, source: balancesOutcome.source };

  const parsed = parseWalletBalances(balancesOutcome.json);
  if (!parsed) {
    return {
      value: null,
      source: { ...balancesOutcome.source, mode: "unavailable", note: "wallet balances response contained no balances data" },
    };
  }

  const pnlOutcome = await fetchJson(
    EP_PNL,
    `/onchain/wallets/${encodeURIComponent(wallet)}/pnl?networks=solana`,
    `wallet-pnl--${wallet}`,
    { analystOnly: true },
  );
  const pnl = pnlOutcome.ok ? parseWalletPnlForToken(pnlOutcome.json, address) : null;

  const holding = parsed.rows.find((r) => r.address === address) ?? null;
  const summedTotal = parsed.rows.reduce<number | null>((acc, r) => (r.valueUsd === null ? acc : (acc ?? 0) + r.valueUsd), null);
  const walletTotalUsd = parsed.totalUsd ?? summedTotal;
  const tokenValueUsd = holding?.valueUsd ?? null;
  // Our computation (labeled as such in the type).
  const exposurePct =
    tokenValueUsd !== null && walletTotalUsd !== null && walletTotalUsd > 0
      ? Number(((tokenValueUsd / walletTotalUsd) * 100).toFixed(4))
      : null;

  const categoryIds = comparables.value ? new Set(comparables.value.coins.map((c) => c.id)) : null;
  const categoryHoldings = categoryIds
    ? parsed.rows
        .filter((r) => r.address !== address && r.coinId !== null && categoryIds.has(r.coinId))
        .map((r) => ({ symbol: r.symbol, valueUsd: r.valueUsd }))
    : [];

  const notes: string[] = [];
  if (exposurePct !== null) notes.push("exposurePct computed by us as tokenValueUsd / walletTotalUsd * 100");
  if (parsed.totalUsd === null && summedTotal !== null) notes.push("walletTotalUsd computed by us as the sum of returned balance values");
  if (!holding) notes.push("token not present in returned wallet balances");
  if (!pnlOutcome.ok) notes.push(`PnL unavailable: ${pnlOutcome.source.note ?? "request failed"}`);
  else if (!pnl) notes.push("token not present in wallet PnL token_stats");
  else notes.push("PnL is token-specific, from wallet PnL token_stats");
  notes.push(
    categoryIds
      ? "category holdings matched against the category coins returned by /coins/markets"
      : "category holdings not computed: comparables unavailable",
  );

  return {
    value: {
      wallet,
      tokenValueUsd,
      tokenAmount: holding?.amount ?? null,
      walletTotalUsd,
      exposurePct,
      categoryHoldings,
      pnl,
    },
    source: {
      ...balancesOutcome.source,
      note: notes.join("; "),
      raw: { balances: balancesOutcome.json, pnl: pnlOutcome.source.raw ?? pnlOutcome.json },
    },
  };
}

/* ------------------------------ resolution ------------------------------ */

interface Resolved {
  address: string;
  via: "address" | "ticker";
  tickerQuery: string | null;
  coinId: string | null;
}

function solanaPlatformAddress(coinJson: unknown): string | null {
  const root = obj(coinJson);
  const direct = str(obj(root?.platforms)?.solana);
  if (direct && isSolanaAddress(direct)) return direct;
  const detailed = str(obj(obj(root?.detail_platforms)?.solana)?.contract_address);
  return detailed && isSolanaAddress(detailed) ? detailed : null;
}

function parseOnchainSearch(json: unknown, query: string): { address: string; coinId: string | null } | null {
  const root = obj(json);
  const included = Array.isArray(root?.included) ? root.included : [];
  const data = Array.isArray(root?.data) ? root.data : [];
  const baseIds = new Set<string>();
  for (const pool of data) {
    const rel = obj(obj(pool)?.relationships);
    const baseId = str(obj(obj(rel?.base_token)?.data)?.id);
    const addr = stripNetworkPrefix(baseId);
    if (addr) baseIds.add(addr);
  }
  interface Tok {
    address: string;
    symbol: string | null;
    coinId: string | null;
    isBase: boolean;
  }
  const tokens: Tok[] = [];
  for (const item of included) {
    const it = obj(item);
    if (it?.type !== "token") continue;
    const attrs = obj(it.attributes);
    const address = str(attrs?.address) ?? stripNetworkPrefix(str(it.id));
    if (!address || !isSolanaAddress(address)) continue;
    tokens.push({ address, symbol: str(attrs?.symbol), coinId: str(attrs?.coingecko_coin_id), isBase: baseIds.has(address) });
  }
  const q = query.toLowerCase();
  const pick =
    tokens.find((t) => t.isBase && t.symbol?.toLowerCase() === q) ??
    tokens.find((t) => t.symbol?.toLowerCase() === q) ??
    tokens.find((t) => t.isBase) ??
    tokens[0] ??
    null;
  if (pick) return { address: pick.address, coinId: pick.coinId };
  // No included tokens: fall back to the first pool's base_token relationship.
  for (const addr of baseIds) {
    if (isSolanaAddress(addr)) return { address: addr, coinId: null };
  }
  return null;
}

async function resolveInternal(input: string): Promise<Resolved | null> {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (isSolanaAddress(trimmed)) return { address: trimmed, via: "address", tickerQuery: null, coinId: null };

  const query = trimmed.replace(/^\$+/, "").trim();
  if (!query) return null;

  // 1) CoinGecko /search -> coin detail platforms.solana
  const searchOutcome = await fetchJson(EP_SEARCH, `/search?query=${encodeURIComponent(query)}`, `search--${slugify(query)}`);
  let firstCandidateId: string | null = null;
  if (searchOutcome.ok) {
    const coinsRaw = obj(searchOutcome.json)?.coins;
    const coins = (Array.isArray(coinsRaw) ? coinsRaw : [])
      .map((c) => obj(c))
      .filter((c): c is Obj => c !== null && str(c.id) !== null);
    const q = query.toLowerCase();
    const ranked = [...coins].sort((a, b) => {
      const score = (c: Obj): number =>
        str(c.symbol)?.toLowerCase() === q ? 0 : str(c.name)?.toLowerCase() === q ? 1 : 2;
      return score(a) - score(b);
    });
    firstCandidateId = ranked.length > 0 ? str(ranked[0]?.id) : null;
    for (const candidate of ranked.slice(0, 3)) {
      const coinId = str(candidate.id);
      if (!coinId) continue;
      const coinOutcome = await fetchJson(EP_COIN, coinPath(coinId), `coin--${slugify(coinId)}`);
      if (!coinOutcome.ok) continue;
      const address = solanaPlatformAddress(coinOutcome.json);
      if (address) return { address, via: "ticker", tickerQuery: query, coinId };
    }
  }

  // 2) Onchain pool search (long-tail tokens, and native SOL -> wSOL mint)
  const onchainOutcome = await fetchJson(
    EP_ONCHAIN_SEARCH,
    `/onchain/search/pools?query=${encodeURIComponent(query)}&network=solana&include=base_token,quote_token`,
    `onchain-search--${slugify(query)}`,
  );
  if (onchainOutcome.ok) {
    const hit = parseOnchainSearch(onchainOutcome.json, query);
    if (hit) return { address: hit.address, via: "ticker", tickerQuery: query, coinId: hit.coinId ?? firstCandidateId };
  }
  return null;
}

export async function resolveToken(
  input: string,
): Promise<{ address: string; via: "address" | "ticker"; tickerQuery: string | null } | null> {
  try {
    const resolved = await resolveInternal(input);
    if (!resolved) return null;
    return { address: resolved.address, via: resolved.via, tickerQuery: resolved.tickerQuery };
  } catch {
    return null;
  }
}

/* ------------------------------ bundle ------------------------------ */

export async function fetchTokenBundle(input: string, wallet?: string | null): Promise<TokenBundle> {
  const generatedAt = new Date().toISOString();
  let resolved: Resolved | null = null;
  try {
    resolved = await resolveInternal(input);
  } catch {
    resolved = null;
  }

  if (!resolved) {
    const trimmed = input.trim();
    const note = "could not resolve input to a Solana token address via CoinGecko search";
    const un = <T,>(endpoint: string, path: string): Sourced<T> => unavailable<T>(endpoint, `${baseUrl()}${path}`, note);
    return {
      address: trimmed || input,
      resolvedVia: isSolanaAddress(trimmed) ? "address" : "ticker",
      tickerQuery: isSolanaAddress(trimmed) ? null : trimmed.replace(/^\$+/, "") || null,
      price: un(EP_PRICE, "/onchain/simple/networks/solana/token_price/{address}"),
      info: un(EP_INFO, "/onchain/networks/solana/tokens/{address}/info"),
      market: un(EP_MARKET, "/onchain/networks/solana/tokens/{address}?include=top_pools"),
      ohlcv: un(EP_OHLCV, "/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=72"),
      holders: un(EP_HOLDERS, "/onchain/networks/solana/tokens/{address}/top_holders"),
      comparables: un(EP_MARKETS, "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=8"),
      walletExposure: wallet?.trim() ? un(EP_BALANCES, `/onchain/wallets/${encodeURIComponent(wallet.trim())}/balances?networks=solana`) : null,
      generatedAt,
    };
  }

  const { address } = resolved;
  const enc = encodeURIComponent(address);

  const price = await safeBlock<TokenPrice>(EP_PRICE, `${baseUrl()}/onchain/simple/networks/solana/token_price/${enc}`, async () => {
    const outcome = await fetchJson(
      EP_PRICE,
      `/onchain/simple/networks/solana/token_price/${enc}?include_24hr_price_change=true`,
      `token-price--${address}`,
    );
    return sourcedFrom(outcome, (j) => parseTokenPrice(j, address), "token price not present in response for this address");
  });

  const info = await safeBlock<TokenInfo>(EP_INFO, `${baseUrl()}/onchain/networks/solana/tokens/${enc}/info`, async () => {
    const outcome = await fetchJson(EP_INFO, `/onchain/networks/solana/tokens/${enc}/info`, `token-info--${address}`);
    return sourcedFrom(outcome, parseTokenInfo, "token info response contained no usable metadata fields");
  });

  const market = await safeBlock<TokenMarket>(EP_MARKET, `${baseUrl()}/onchain/networks/solana/tokens/${enc}`, async () => {
    const outcome = await fetchJson(EP_MARKET, `/onchain/networks/solana/tokens/${enc}?include=top_pools`, `token-market--${address}`);
    return sourcedFrom(outcome, parseTokenMarket, "token market response contained no price, reserve or pool data");
  });

  const coinId = resolved.coinId ?? extractCoinId(info.source.raw) ?? extractCoinId(market.source.raw);

  const ohlcv = await safeBlock<{ poolAddress: string; points: OhlcvPoint[] }>(
    EP_OHLCV,
    `${baseUrl()}/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=72`,
    async () => {
      const poolAddress = market.value?.topPools[0]?.address ?? null;
      if (!poolAddress) {
        return unavailable<{ poolAddress: string; points: OhlcvPoint[] }>(
          EP_OHLCV,
          `${baseUrl()}/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=72`,
          "no top pool in token market data; pool OHLCV unavailable",
        );
      }
      const outcome = await fetchJson(
        EP_OHLCV,
        `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=1&limit=72`,
        `ohlcv--${poolAddress}`,
      );
      const sourced = sourcedFrom(outcome, parseOhlcv, "OHLCV list empty or missing in response");
      return sourced.value
        ? { value: { poolAddress, points: sourced.value }, source: sourced.source }
        : { value: null, source: sourced.source };
    },
  );

  const holders = await safeBlock<HoldersData>(EP_HOLDERS, `${baseUrl()}/onchain/networks/solana/tokens/${enc}/top_holders`, async () => {
    const outcome = await fetchJson(EP_HOLDERS, `/onchain/networks/solana/tokens/${enc}/top_holders`, `top-holders--${address}`, {
      analystOnly: true,
    });
    const sourced = sourcedFrom(outcome, parseHolders, "top holders response contained no holder entries");
    if (sourced.value && sourced.value.topNSharePct !== null) {
      const note = [sourced.source.note, "topNSharePct computed by us as the sum of returned holder percentages"]
        .filter((n): n is string => typeof n === "string" && n !== "")
        .join("; ");
      return { value: sourced.value, source: { ...sourced.source, note } };
    }
    return sourced;
  });

  const comparables = await safeBlock<ComparablesData>(EP_MARKETS, `${baseUrl()}/coins/markets`, () => fetchComparables(coinId));

  const walletExposure = wallet?.trim()
    ? await safeBlock<WalletExposure>(
        EP_BALANCES,
        `${baseUrl()}/onchain/wallets/${encodeURIComponent(wallet.trim())}/balances?networks=solana`,
        () => fetchWalletExposure(address, wallet.trim(), comparables),
      )
    : null;

  return {
    address,
    resolvedVia: resolved.via,
    tickerQuery: resolved.tickerQuery,
    price,
    info,
    market,
    ohlcv,
    holders,
    comparables,
    walletExposure,
    generatedAt,
  };
}
