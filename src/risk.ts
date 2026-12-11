/**
 * Risk flags + our composite risk score.
 *
 * GROUNDING: every flag is triggered only by values present in the
 * TokenBundle, and carries the exact figure(s) that triggered it. When a
 * flag's inputs are unavailable the flag is skipped entirely — the memo's
 * Data gaps section notes the missing input instead of guessing.
 *
 * The score is OUR computation from CoinGecko data, never a CoinGecko field.
 */

import type {
  Figure,
  PoolSummary,
  RiskFlag,
  SourceRef,
  TokenBundle,
} from "./types.js";

/* ---------------- Formatting helpers (raw values only) ---------------- */

function isFiniteNumber(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Compact USD for reserves / market caps / volumes: $1.23M, $4.50K, $12.30. */
export function fmtUsd(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${sign}$${trimZeros((abs / 1e9).toFixed(2))}B`;
  if (abs >= 1e6) return `${sign}$${trimZeros((abs / 1e6).toFixed(2))}M`;
  if (abs >= 1e3) return `${sign}$${trimZeros((abs / 1e3).toFixed(2))}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

/** USD price with significant digits for small prices: $0.0001234, $12.30. */
export function fmtPriceUsd(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  if (v === 0) return "$0";
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1e6) return fmtUsd(v);
  if (abs >= 1) {
    return `${sign}$${abs.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  // Four significant digits, expanded to plain decimal (never exponent form).
  const decimals = Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(abs))));
  return `${sign}$${trimZeros(abs.toFixed(decimals))}`;
}

/** Percent with two decimals; pass signed=true for changes (+3.20% / -62.50%). */
export function fmtPct(v: number | null | undefined, signed = false): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  const body = `${Math.abs(v).toFixed(2)}%`;
  if (v < 0) return `-${body}`;
  return signed && v > 0 ? `+${body}` : body;
}

/** Integer with thousands separators: 1,230,000. */
export function fmtInt(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  return Math.round(v).toLocaleString("en-US");
}

/** Compact count: 1.23M, 4.50K, 120. */
export function fmtCompact(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${trimZeros((v / 1e9).toFixed(2))}B`;
  if (abs >= 1e6) return `${trimZeros((v / 1e6).toFixed(2))}M`;
  if (abs >= 1e3) return `${trimZeros((v / 1e3).toFixed(2))}K`;
  return fmtInt(v);
}

/** Ratio display: 20.00x. */
export function fmtRatio(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  return `${v.toFixed(2)}x`;
}

/** Age in days with one decimal: 2.0 days. */
export function fmtDays(v: number | null | undefined): string {
  if (!isFiniteNumber(v)) return "data unavailable";
  return `${v.toFixed(1)} days`;
}

/** Shorten an address for display only (rawValue keeps the full address). */
export function shortAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/** ISO date part (YYYY-MM-DD) of an ISO timestamp, for display only. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "data unavailable";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "data unavailable";
  return new Date(t).toISOString().slice(0, 10);
}

function trimZeros(s: string): string {
  if (!s.includes(".")) return s;
  return s.replace(/0+$/, "").replace(/\.$/, "");
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/* ---------------- Figure helpers ---------------- */

export function figure(
  label: string,
  rawValue: number | string | boolean | null,
  display: string,
  source: SourceRef,
): Figure {
  return { label, display, rawValue, source };
}

export function unavailableFigure(label: string, source: SourceRef): Figure {
  return { label, display: "data unavailable", rawValue: null, source };
}

/** Numeric figure: unavailable when the value is null/non-finite. */
export function numFigure(
  label: string,
  value: number | null | undefined,
  format: (v: number) => string,
  source: SourceRef,
): Figure {
  if (!isFiniteNumber(value)) return unavailableFigure(label, source);
  return figure(label, value, format(value), source);
}

/** String figure: unavailable when null/empty. rawValue is the exact string. */
export function strFigure(
  label: string,
  value: string | null | undefined,
  source: SourceRef,
  display?: string,
): Figure {
  if (value === null || value === undefined || value === "") {
    return unavailableFigure(label, source);
  }
  return figure(label, value, display ?? value, source);
}

/* ---------------- Value pickers (shared by risk + memo) ---------------- */

export interface Picked {
  value: number | null;
  source: SourceRef;
}

/** Price: market block first, then the dedicated price block. */
export function pickPriceUsd(bundle: TokenBundle): Picked {
  if (isFiniteNumber(bundle.market.value?.priceUsd)) {
    return { value: bundle.market.value.priceUsd, source: bundle.market.source };
  }
  if (isFiniteNumber(bundle.price.value?.priceUsd)) {
    return { value: bundle.price.value.priceUsd, source: bundle.price.source };
  }
  return { value: null, source: bundle.price.source };
}

/** 24h price change %: market block first, then the price block. */
export function pickChange24hPct(bundle: TokenBundle): Picked {
  if (isFiniteNumber(bundle.market.value?.priceChange24hPct)) {
    return { value: bundle.market.value.priceChange24hPct, source: bundle.market.source };
  }
  if (isFiniteNumber(bundle.price.value?.change24hPct)) {
    return { value: bundle.price.value.change24hPct, source: bundle.price.source };
  }
  return { value: null, source: bundle.market.source };
}

/** Holder count: holders block first, then token info. */
export function pickHolderCount(bundle: TokenBundle): Picked {
  if (isFiniteNumber(bundle.holders.value?.holderCount)) {
    return { value: bundle.holders.value.holderCount, source: bundle.holders.source };
  }
  if (isFiniteNumber(bundle.info.value?.holderCount)) {
    return { value: bundle.info.value.holderCount, source: bundle.info.source };
  }
  return { value: null, source: bundle.holders.source };
}

/** Age in days of a pool at bundle.generatedAt (our computation), or null. */
export function poolAgeDays(pool: PoolSummary, generatedAt: string): number | null {
  if (!pool.poolCreatedAt) return null;
  const created = Date.parse(pool.poolCreatedAt);
  const generated = Date.parse(generatedAt);
  if (Number.isNaN(created) || Number.isNaN(generated)) return null;
  return round1((generated - created) / 86_400_000);
}

/** The oldest returned top pool with a parseable creation time, or null. */
export function oldestPool(
  bundle: TokenBundle,
): { pool: PoolSummary; ageDays: number } | null {
  const pools = bundle.market.value?.topPools ?? [];
  let best: { pool: PoolSummary; ageDays: number } | null = null;
  for (const pool of pools) {
    const age = poolAgeDays(pool, bundle.generatedAt);
    if (age === null) continue;
    if (best === null || age > best.ageDays) best = { pool, ageDays: age };
  }
  return best;
}

/* ---------------- Risk flags ---------------- */

const SEVERITY_RANK: Record<RiskFlag["severity"], number> = {
  critical: 0,
  warning: 1,
  info: 2,
  ok: 3,
};

export function evaluateFlags(bundle: TokenBundle): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const info = bundle.info.value;
  const market = bundle.market.value;
  const holders = bundle.holders.value;

  // mint_authority_live (critical)
  if (info?.mintAuthorityLive === true) {
    flags.push({
      id: "mint_authority_live",
      severity: "critical",
      title: "Mint authority live",
      detail:
        "Mint authority status: live. While the mint authority is live, new tokens can still be minted, which can dilute existing holders.",
      figures: [figure("Mint authority live", true, "live", bundle.info.source)],
    });
  }

  // freeze_authority_live (critical)
  if (info?.freezeAuthorityLive === true) {
    flags.push({
      id: "freeze_authority_live",
      severity: "critical",
      title: "Freeze authority live",
      detail:
        "Freeze authority status: live. While the freeze authority is live, holder accounts can be frozen, which can prevent selling or transferring.",
      figures: [figure("Freeze authority live", true, "live", bundle.info.source)],
    });
  }

  // thin_liquidity (critical < $10k total reserve; warning < $100k)
  const reserve = isFiniteNumber(market?.totalReserveUsd) ? market.totalReserveUsd : null;
  if (reserve !== null) {
    const reserveFig = figure(
      "Total reserve (liquidity)",
      reserve,
      fmtUsd(reserve),
      bundle.market.source,
    );
    if (reserve < 10_000) {
      flags.push({
        id: "thin_liquidity",
        severity: "critical",
        title: "Thin liquidity",
        detail: `Total reserve is ${fmtUsd(reserve)}, below the ten-thousand-dollar critical threshold. Exiting a position against this little liquidity can move the price sharply.`,
        figures: [reserveFig],
      });
    } else if (reserve < 100_000) {
      flags.push({
        id: "thin_liquidity",
        severity: "warning",
        title: "Thin liquidity",
        detail: `Total reserve is ${fmtUsd(reserve)}, below the one-hundred-thousand-dollar warning threshold. Modest trades can move the price noticeably.`,
        figures: [reserveFig],
      });
    }
  }

  // low_gt_score (warning < 40; critical < 20) — GT Score is a CoinGecko field.
  const gtScore = isFiniteNumber(info?.gtScore) ? info.gtScore : null;
  if (gtScore !== null) {
    const gtFig = figure(
      "GT Score (CoinGecko field)",
      gtScore,
      fmtInt(gtScore),
      bundle.info.source,
    );
    if (gtScore < 20) {
      flags.push({
        id: "low_gt_score",
        severity: "critical",
        title: "Low GT Score",
        detail: `GT Score is ${fmtInt(gtScore)}, below twenty. GT Score is a CoinGecko field; a score this low sits in the weakest band of that metric.`,
        figures: [gtFig],
      });
    } else if (gtScore < 40) {
      flags.push({
        id: "low_gt_score",
        severity: "warning",
        title: "Low GT Score",
        detail: `GT Score is ${fmtInt(gtScore)}, below forty. GT Score is a CoinGecko field; this score sits in a weak band of that metric.`,
        figures: [gtFig],
      });
    }
  }

  // holder_concentration (warning top share > 50%; critical > 80%).
  // topNSharePct is our computation (sum of returned top holders), labeled.
  const share = isFiniteNumber(holders?.topNSharePct) ? holders.topNSharePct : null;
  if (share !== null && holders) {
    const shareFig = figure(
      "Top holders' share of supply (our computation: sum of returned top holders)",
      share,
      fmtPct(share),
      bundle.holders.source,
    );
    const countFig = figure(
      "Top holders returned",
      holders.topHolders.length,
      fmtInt(holders.topHolders.length),
      bundle.holders.source,
    );
    if (share > 80) {
      flags.push({
        id: "holder_concentration",
        severity: "critical",
        title: "Holder concentration",
        detail: `The returned top holders together hold ${fmtPct(share)} of supply (our computation: sum of the returned top holders' percentages), above the eighty-percent critical threshold. A small number of wallets can move or exit the market at once.`,
        figures: [shareFig, countFig],
      });
    } else if (share > 50) {
      flags.push({
        id: "holder_concentration",
        severity: "warning",
        title: "Holder concentration",
        detail: `The returned top holders together hold ${fmtPct(share)} of supply (our computation: sum of the returned top holders' percentages), more than half of supply. Selling by a few wallets can move the price sharply.`,
        figures: [shareFig, countFig],
      });
    }
  }

  // few_holders (warning < 500; info < 2000)
  const holderCount = pickHolderCount(bundle);
  if (holderCount.value !== null) {
    const hcFig = figure(
      "Holder count",
      holderCount.value,
      fmtInt(holderCount.value),
      holderCount.source,
    );
    if (holderCount.value < 500) {
      flags.push({
        id: "few_holders",
        severity: "warning",
        title: "Few holders",
        detail: `Holder count is ${fmtInt(holderCount.value)}, below five hundred. A holder base this small means few independent buyers stand behind the price.`,
        figures: [hcFig],
      });
    } else if (holderCount.value < 2_000) {
      flags.push({
        id: "few_holders",
        severity: "info",
        title: "Few holders",
        detail: `Holder count is ${fmtInt(holderCount.value)}, below two thousand. The holder base is still small.`,
        figures: [hcFig],
      });
    }
  }

  // young_pool (warning: oldest top pool < 7 days; info < 30 days)
  const oldest = oldestPool(bundle);
  if (oldest) {
    const { pool, ageDays } = oldest;
    const figures: Figure[] = [
      figure(
        "Oldest top pool age (our computation from pool creation time)",
        ageDays,
        fmtDays(ageDays),
        bundle.market.source,
      ),
      strFigure("Oldest top pool created", pool.poolCreatedAt, bundle.market.source, fmtDate(pool.poolCreatedAt)),
      strFigure("Oldest top pool address", pool.address, bundle.market.source, shortAddress(pool.address)),
    ];
    if (ageDays < 7) {
      flags.push({
        id: "young_pool",
        severity: "warning",
        title: "Young pool",
        detail: `The oldest returned top pool was created on ${fmtDate(pool.poolCreatedAt)}, ${fmtDays(ageDays)} before this memo's data timestamp — under one week old. Very young pools have little trading history to judge.`,
        figures,
      });
    } else if (ageDays < 30) {
      flags.push({
        id: "young_pool",
        severity: "info",
        title: "Young pool",
        detail: `The oldest returned top pool was created on ${fmtDate(pool.poolCreatedAt)}, ${fmtDays(ageDays)} before this memo's data timestamp — under thirty days old. The pool is still young.`,
        figures,
      });
    }
  }

  // volume_liquidity_divergence (warning: 24h volume > 5x total reserve) — our heuristic.
  const volume = isFiniteNumber(market?.volume24hUsd) ? market.volume24hUsd : null;
  if (volume !== null && reserve !== null && reserve > 0) {
    const ratio = round2(volume / reserve);
    if (ratio > 5) {
      flags.push({
        id: "volume_liquidity_divergence",
        severity: "warning",
        title: "Volume–liquidity divergence",
        detail: `24h volume is ${fmtUsd(volume)} against total reserve of ${fmtUsd(reserve)} — a ratio of ${fmtRatio(ratio)} (our heuristic: 24h volume divided by total reserve). Volume many times larger than the liquidity backing it can indicate wash trading.`,
        figures: [
          figure("24h volume", volume, fmtUsd(volume), bundle.market.source),
          figure("Total reserve (liquidity)", reserve, fmtUsd(reserve), bundle.market.source),
          figure(
            "24h volume / total reserve (our heuristic)",
            ratio,
            fmtRatio(ratio),
            bundle.market.source,
          ),
        ],
      });
    }
  }

  // sharp_price_move (warning: |24h change| > 50%)
  const change = pickChange24hPct(bundle);
  if (change.value !== null && Math.abs(change.value) > 50) {
    flags.push({
      id: "sharp_price_move",
      severity: "warning",
      title: "Sharp 24h price move",
      detail: `The 24h price change is ${fmtPct(change.value, true)}, a move of more than half the price within a day. Moves this large signal extreme volatility.`,
      figures: [
        figure("24h price change", change.value, fmtPct(change.value, true), change.source),
      ],
    });
  }

  // fdv_mcap_gap (info: FDV > 3x market cap when both present)
  const fdv = isFiniteNumber(market?.fdvUsd) ? market.fdvUsd : null;
  const mcap = isFiniteNumber(market?.marketCapUsd) ? market.marketCapUsd : null;
  if (fdv !== null && mcap !== null && mcap > 0) {
    const ratio = round2(fdv / mcap);
    if (ratio > 3) {
      flags.push({
        id: "fdv_mcap_gap",
        severity: "info",
        title: "FDV well above market cap",
        detail: `Fully diluted valuation is ${fmtUsd(fdv)} versus market cap of ${fmtUsd(mcap)} — a ratio of ${fmtRatio(ratio)} (our computation: FDV divided by market cap). A gap this large implies substantial supply not yet in the market cap, which can dilute holders as it unlocks.`,
        figures: [
          figure("Fully diluted valuation (FDV)", fdv, fmtUsd(fdv), bundle.market.source),
          figure("Market cap", mcap, fmtUsd(mcap), bundle.market.source),
          figure("FDV / market cap (our computation)", ratio, fmtRatio(ratio), bundle.market.source),
        ],
      });
    }
  }

  // wallet_overexposure (warning > 25%; critical > 50%)
  const exposure = bundle.walletExposure?.value ?? null;
  const exposurePct = isFiniteNumber(exposure?.exposurePct) ? exposure.exposurePct : null;
  if (exposurePct !== null && exposure && bundle.walletExposure) {
    const src = bundle.walletExposure.source;
    const figures: Figure[] = [
      figure(
        "Wallet exposure to this token (our computation: token value / wallet total)",
        exposurePct,
        fmtPct(exposurePct),
        src,
      ),
      numFigure("Token value in wallet", exposure.tokenValueUsd, fmtUsd, src),
      numFigure("Wallet total value", exposure.walletTotalUsd, fmtUsd, src),
    ];
    if (exposurePct > 50) {
      flags.push({
        id: "wallet_overexposure",
        severity: "critical",
        title: "Wallet overexposure",
        detail: `This token makes up ${fmtPct(exposurePct)} of the wallet's returned value (our computation: token value divided by wallet total), above the fifty-percent critical threshold. Most of the wallet rides on this single token.`,
        figures,
      });
    } else if (exposurePct > 25) {
      flags.push({
        id: "wallet_overexposure",
        severity: "warning",
        title: "Wallet overexposure",
        detail: `This token makes up ${fmtPct(exposurePct)} of the wallet's returned value (our computation: token value divided by wallet total), above the twenty-five-percent warning threshold. A large share of the wallet rides on this single token.`,
        figures,
      });
    }
  }

  // healthy_liquidity (ok: reserve >= $1M and no critical flags)
  if (reserve !== null && reserve >= 1_000_000 && !flags.some((f) => f.severity === "critical")) {
    flags.push({
      id: "healthy_liquidity",
      severity: "ok",
      title: "Healthy liquidity depth",
      detail: `Total reserve is ${fmtUsd(reserve)}, at or above the one-million-dollar depth mark, with no critical flags in the available data.`,
      figures: [
        figure("Total reserve (liquidity)", reserve, fmtUsd(reserve), bundle.market.source),
      ],
    });
  }

  // Stable sort: critical first, then warning, info, ok.
  return flags
    .map((flag, i) => ({ flag, i }))
    .sort((a, b) => SEVERITY_RANK[a.flag.severity] - SEVERITY_RANK[b.flag.severity] || a.i - b.i)
    .map(({ flag }) => flag);
}

/* ---------------- Our risk score ---------------- */

/**
 * Our risk score (computed by this agent from CoinGecko data — not a
 * CoinGecko field): start at 100, subtract 25 per critical flag, 10 per
 * warning, 3 per info flag, clamp to 0..100. Returns null when fewer than
 * three of the {price, info, market} blocks have data.
 */
export function computeOurRiskScore(bundle: TokenBundle, flags: RiskFlag[]): number | null {
  const blocksWithData = [bundle.price, bundle.info, bundle.market].filter(
    (b) => b.value !== null,
  ).length;
  if (blocksWithData < 3) return null;

  let score = 100;
  for (const flag of flags) {
    if (flag.severity === "critical") score -= 25;
    else if (flag.severity === "warning") score -= 10;
    else if (flag.severity === "info") score -= 3;
    // "ok" flags add nothing.
  }
  return Math.max(0, Math.min(100, score));
}
