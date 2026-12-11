import type {
  Sourced,
  SourceRef,
  TokenBundle,
  TokenInfo,
  TokenMarket,
  TokenPrice,
  HoldersData,
  ComparablesData,
  WalletExposure,
} from "../src/types.js";

export function src(endpoint: string, mode: SourceRef["mode"] = "fixture"): SourceRef {
  return {
    endpoint,
    url: `https://pro-api.coingecko.com/api/v3${endpoint}`,
    fetchedAt: "2026-12-12T00:00:00.000Z",
    mode,
  };
}

export function ok<T>(endpoint: string, value: T): Sourced<T> {
  return { value, source: src(endpoint) };
}

export function missing<T>(endpoint: string, note = "HTTP 401 — requires Analyst plan"): Sourced<T> {
  return { value: null, source: { ...src(endpoint, "unavailable"), note } };
}

export const ADDRESS = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

export function riskyBundle(): TokenBundle {
  const price: TokenPrice = { priceUsd: 0.0000123, change24hPct: -62.5 };
  const info: TokenInfo = {
    name: "Risky Token",
    symbol: "RISK",
    imageUrl: null,
    gtScore: 18,
    mintAuthorityLive: true,
    freezeAuthorityLive: true,
    holderCount: 120,
    description: null,
    websites: [],
  };
  const market: TokenMarket = {
    priceUsd: 0.0000123,
    fdvUsd: 12_300_000,
    marketCapUsd: 1_230_000,
    totalReserveUsd: 4_500,
    volume24hUsd: 90_000,
    priceChange24hPct: -62.5,
    topPools: [
      {
        address: "PoolAddr1111111111111111111111111111111111",
        name: "RISK / SOL",
        dexId: "raydium",
        baseTokenPriceUsd: 0.0000123,
        reserveUsd: 4_500,
        volume24hUsd: 90_000,
        poolCreatedAt: "2026-12-10T00:00:00.000Z",
        transactions24h: { buys: 300, sells: 280 },
      },
    ],
  };
  const holders: HoldersData = {
    topHolders: [{ address: "Whale111111111111111111111111111111111111", percentage: 55, amount: "550000000" }],
    topNSharePct: 87,
    holderCount: 120,
  };
  const comparables: ComparablesData = {
    categoryId: "solana-meme-coins",
    categoryName: "Solana Meme Coins",
    coins: [{ id: "bonk", symbol: "bonk", name: "Bonk", priceUsd: 0.00001, marketCapUsd: 800_000_000, change24hPct: 3.2 }],
  };
  const exposure: WalletExposure = {
    wallet: "Wallet11111111111111111111111111111111111",
    tokenValueUsd: 6_000,
    tokenAmount: "487804878",
    walletTotalUsd: 10_000,
    exposurePct: 60,
    categoryHoldings: [{ symbol: "bonk", valueUsd: 500 }],
    pnl: null,
  };
  return {
    address: ADDRESS,
    resolvedVia: "address",
    tickerQuery: null,
    price: ok("/onchain/simple/networks/solana/token_price/{address}", price),
    info: ok("/onchain/networks/solana/tokens/{address}/info", info),
    market: ok("/onchain/networks/solana/tokens/{address}", market),
    ohlcv: ok("/onchain/networks/solana/pools/{pool}/ohlcv/hour", {
      poolAddress: "PoolAddr1111111111111111111111111111111111",
      points: [
        { t: 1765400000, open: 0.00003, high: 0.000032, low: 0.000011, close: 0.0000123, volumeUsd: 90_000 },
      ],
    }),
    holders: ok("/onchain/networks/solana/tokens/{address}/top_holders", holders),
    comparables: ok("/coins/markets", comparables),
    walletExposure: ok("/onchain/wallets/{address}/balances", exposure),
    generatedAt: "2026-12-12T00:00:00.000Z",
  };
}

export function emptyBundle(): TokenBundle {
  return {
    address: ADDRESS,
    resolvedVia: "address",
    tickerQuery: null,
    price: missing("/onchain/simple/networks/solana/token_price/{address}"),
    info: missing("/onchain/networks/solana/tokens/{address}/info"),
    market: missing("/onchain/networks/solana/tokens/{address}"),
    ohlcv: missing("/onchain/networks/solana/pools/{pool}/ohlcv/hour"),
    holders: missing("/onchain/networks/solana/tokens/{address}/top_holders"),
    comparables: missing("/coins/markets"),
    walletExposure: null,
    generatedAt: "2026-12-12T00:00:00.000Z",
  };
}

/** Collect every primitive value present anywhere in a bundle (for grounding checks). */
export function collectValues(v: unknown, out = new Set<string>()): Set<string> {
  if (v === null || v === undefined) return out;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") {
    out.add(String(v));
    return out;
  }
  if (Array.isArray(v)) {
    for (const x of v) collectValues(x, out);
    return out;
  }
  if (typeof v === "object") {
    for (const x of Object.values(v as Record<string, unknown>)) collectValues(x, out);
  }
  return out;
}
