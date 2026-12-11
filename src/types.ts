/**
 * Shared type contract for the Solana Token Due-Diligence Agent.
 *
 * GROUNDING RULE (hackathon-critical): every figure shown to a user must come
 * from an API response captured in a `Sourced<T>`. `value === null` means the
 * data was unavailable and the UI/memo MUST render an explicit
 * "data unavailable" state — never an invented number.
 */

export type DataMode = "live" | "fixture" | "unavailable";

export interface SourceRef {
  /** CoinGecko endpoint path, e.g. "/onchain/networks/solana/tokens/{address}/info" */
  endpoint: string;
  /** Full request URL (never contains the API key — key travels in a header). */
  url: string;
  /** ISO timestamp of when the response was fetched (or fixture recorded). */
  fetchedAt: string;
  mode: DataMode;
  /** Human note, e.g. "Analyst plan required", "HTTP 429", "fixture: docs example". */
  note?: string;
  /** The raw JSON response (or error body), kept for the raw-response viewer. */
  raw?: unknown;
}

export interface Sourced<T> {
  value: T | null;
  source: SourceRef;
}

export function unavailable<T>(endpoint: string, url: string, note: string): Sourced<T> {
  return {
    value: null,
    source: { endpoint, url, fetchedAt: new Date().toISOString(), mode: "unavailable", note },
  };
}

/* ---------------- Token data shapes (parsed from CoinGecko responses) ---------------- */

export interface TokenPrice {
  priceUsd: number | null;
  /** 24h change in percent, when present in the response. */
  change24hPct: number | null;
}

export interface TokenInfo {
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  /** CoinGecko GT Score (0-100) when present. This IS a CoinGecko field. */
  gtScore: number | null;
  /** True when mint authority is still live (supply can be inflated). */
  mintAuthorityLive: boolean | null;
  /** True when freeze authority is still live (holders can be frozen). */
  freezeAuthorityLive: boolean | null;
  holderCount: number | null;
  description: string | null;
  websites: string[];
}

export interface PoolSummary {
  address: string;
  name: string | null;
  dexId: string | null;
  baseTokenPriceUsd: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  /** ISO timestamp the pool was created, when present. */
  poolCreatedAt: string | null;
  transactions24h: { buys: number | null; sells: number | null } | null;
}

export interface TokenMarket {
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  totalReserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  topPools: PoolSummary[];
}

export interface OhlcvPoint {
  /** Unix seconds. */
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number | null;
}

export interface HolderSummary {
  address: string;
  /** Percentage of supply held, when present. */
  percentage: number | null;
  amount: string | null;
}

export interface HoldersData {
  topHolders: HolderSummary[];
  /** Sum of percentages of the returned top holders (our computation, labeled as such). */
  topNSharePct: number | null;
  holderCount: number | null;
}

export interface Comparable {
  id: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  change24hPct: number | null;
}

export interface ComparablesData {
  categoryId: string | null;
  categoryName: string | null;
  coins: Comparable[];
}

export interface WalletExposure {
  wallet: string;
  /** USD value of this wallet's holding of the analyzed token, when present. */
  tokenValueUsd: number | null;
  tokenAmount: string | null;
  /** Total USD value of the wallet across returned balances. */
  walletTotalUsd: number | null;
  /** tokenValueUsd / walletTotalUsd * 100 (our computation, labeled as such). */
  exposurePct: number | null;
  /** Other holdings in the same CoinGecko category (symbol + USD value). */
  categoryHoldings: { symbol: string | null; valueUsd: number | null }[];
  /** Realized+unrealized PnL fields when the Analyst PnL endpoint returns them. */
  pnl: { realizedUsd: number | null; unrealizedUsd: number | null } | null;
}

/** Everything fetched for one token analysis. Each block is independently sourced. */
export interface TokenBundle {
  address: string;
  /** How the address was resolved: "address" (pasted) or "ticker" (search). */
  resolvedVia: "address" | "ticker";
  tickerQuery: string | null;
  price: Sourced<TokenPrice>;
  info: Sourced<TokenInfo>;
  market: Sourced<TokenMarket>;
  ohlcv: Sourced<{ poolAddress: string; points: OhlcvPoint[] }>;
  holders: Sourced<HoldersData>;
  comparables: Sourced<ComparablesData>;
  walletExposure: Sourced<WalletExposure> | null; // null when no wallet was provided
  generatedAt: string;
}

/* ---------------- Memo shapes ---------------- */

export interface Figure {
  label: string;
  /** Display string, e.g. "$0.000123" or "data unavailable". */
  display: string;
  /** The raw numeric/string value behind the display, for grounding tests. */
  rawValue: number | string | boolean | null;
  source: SourceRef;
}

export type FlagSeverity = "critical" | "warning" | "info" | "ok";

export interface RiskFlag {
  id: string;
  severity: FlagSeverity;
  title: string;
  /** Explanation grounded in the figure(s) that triggered the flag. */
  detail: string;
  figures: Figure[];
}

export interface MemoSection {
  id: string;
  title: string;
  /** Short narrative lines; every number in them must also appear in `figures`. */
  lines: string[];
  figures: Figure[];
}

export interface Memo {
  id: string;
  tokenAddress: string;
  tokenName: string | null;
  tokenSymbol: string | null;
  createdAt: string;
  /** One-line verdict, e.g. "Proceed with caution — 2 critical flags". */
  verdict: string;
  /**
   * Our own composite risk score 0-100 (100 = lowest risk), computed by us
   * from CoinGecko data. MUST always be labeled as our computation.
   * null when too little data to score honestly.
   */
  ourRiskScore: number | null;
  flags: RiskFlag[];
  sections: MemoSection[];
  /** Data mode summary for the banner: live, fixture, or mixed. */
  dataMode: "live" | "fixture" | "mixed";
  /** The full bundle, retained so the memo page can show raw responses. */
  bundle: TokenBundle;
}

/* ---------------- Watchlist shapes ---------------- */

export interface WatchEntry {
  id: string;
  tokenAddress: string;
  wallet: string | null;
  label: string | null;
  createdAt: string;
  lastCheckedAt: string | null;
  /** Snapshot of key figures at last check, for change detection. */
  lastSnapshot: WatchSnapshot | null;
  alerts: WatchAlert[];
}

export interface WatchSnapshot {
  priceUsd: number | null;
  totalReserveUsd: number | null;
  holderCount: number | null;
  gtScore: number | null;
  flagIds: string[];
  checkedAt: string;
}

export interface WatchAlert {
  id: string;
  at: string;
  kind: "price_move" | "liquidity_drop" | "new_flag" | "flag_cleared" | "holder_change";
  message: string;
}
