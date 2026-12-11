/**
 * Memo builder: TokenBundle in, sourced due-diligence Memo out.
 *
 * GROUNDING: narrative lines are built by interpolating Figure display
 * strings, so every number in a line also exists as a Figure with its
 * SourceRef. Unavailable data renders as explicit "data unavailable"
 * figures/lines, and the Data gaps section lists every missing block with
 * its source note. Computed values (our risk score, pool ages, ratios,
 * OHLCV window change) are labeled as our computations.
 */

import { randomBytes } from "node:crypto";
import type {
  Figure,
  Memo,
  MemoSection,
  RiskFlag,
  Sourced,
  TokenBundle,
} from "./types.js";
import {
  computeOurRiskScore,
  evaluateFlags,
  figure,
  fmtDate,
  fmtDays,
  fmtInt,
  fmtPct,
  fmtPriceUsd,
  fmtUsd,
  numFigure,
  oldestPool,
  pickChange24hPct,
  pickHolderCount,
  pickPriceUsd,
  poolAgeDays,
  round2,
  shortAddress,
  strFigure,
  unavailableFigure,
} from "./risk.js";

const SCORE_LABEL =
  "Our risk score (computed by this agent from CoinGecko data — not a CoinGecko field)";

const MAX_POOLS_SHOWN = 5;
const MAX_HOLDERS_SHOWN = 10;
const MAX_COMPARABLES_SHOWN = 5;

function memoId(bundle: TokenBundle): string {
  const slug = (bundle.info.value?.symbol ?? "memo")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 16);
  return `${slug || "memo"}-${randomBytes(4).toString("hex")}`;
}

function deriveDataMode(bundle: TokenBundle): Memo["dataMode"] {
  const blocks: Sourced<unknown>[] = [
    bundle.price,
    bundle.info,
    bundle.market,
    bundle.ohlcv,
    bundle.holders,
    bundle.comparables,
  ];
  if (bundle.walletExposure) blocks.push(bundle.walletExposure);
  const modes = blocks.map((b) => b.source.mode);
  if (modes.every((m) => m === "live")) return "live";
  if (modes.every((m) => m === "fixture")) return "fixture";
  return "mixed";
}

function buildVerdict(flags: RiskFlag[], score: number | null): string {
  if (score === null) {
    return "Insufficient data for a verdict — fewer than three core data blocks (price, token info, market) returned data. See the Data gaps section for what is missing.";
  }
  const critical = flags.filter((f) => f.severity === "critical");
  const warnings = flags.filter((f) => f.severity === "warning");
  const names = (list: RiskFlag[]) =>
    list.map((f) => f.title.charAt(0).toLowerCase() + f.title.slice(1)).join(", ");
  if (critical.length >= 2) {
    return `High risk — ${critical.length} critical flags (${names(critical)}).`;
  }
  if (critical.length === 1) {
    return `Elevated risk — 1 critical flag (${names(critical)}).`;
  }
  if (warnings.length > 0) {
    return `Caution — no critical flags, but ${warnings.length} warning flag(s) in the available data (${names(warnings)}).`;
  }
  return "No critical or warning flags found in the available data. That is not a guarantee that the token is sound — review the sections and data gaps below.";
}

/** A source to attach to our computed score figure: a core block that fed it. */
function scoreSource(bundle: TokenBundle) {
  if (bundle.market.value !== null) return bundle.market.source;
  if (bundle.info.value !== null) return bundle.info.source;
  if (bundle.price.value !== null) return bundle.price.source;
  return bundle.market.source;
}

/* ---------------- Section builders ---------------- */

function tokenFactsSection(bundle: TokenBundle): MemoSection {
  const info = bundle.info.value;
  const src = bundle.info.source;
  const holderCount = pickHolderCount(bundle);

  const nameFig = strFigure("Token name", info?.name, src);
  const symbolFig = strFigure("Token symbol", info?.symbol, src);
  const addressFig = figure("Token address", bundle.address, bundle.address, src);
  const gtFig = numFigure("GT Score (CoinGecko field)", info?.gtScore, fmtInt, src);
  const holderFig = numFigure("Holder count", holderCount.value, fmtInt, holderCount.source);
  const mintFig =
    info?.mintAuthorityLive === null || info?.mintAuthorityLive === undefined
      ? unavailableFigure("Mint authority live", src)
      : figure("Mint authority live", info.mintAuthorityLive, info.mintAuthorityLive ? "live" : "not live", src);
  const freezeFig =
    info?.freezeAuthorityLive === null || info?.freezeAuthorityLive === undefined
      ? unavailableFigure("Freeze authority live", src)
      : figure("Freeze authority live", info.freezeAuthorityLive, info.freezeAuthorityLive ? "live" : "not live", src);

  const figures: Figure[] = [nameFig, symbolFig, addressFig, gtFig, holderFig, mintFig, freezeFig];
  const lines: string[] = [
    `Name: ${nameFig.display}. Symbol: ${symbolFig.display}.`,
    `Token address: ${addressFig.display}.`,
    `GT Score (a CoinGecko field): ${gtFig.display}.`,
    `Holder count: ${holderFig.display}.`,
    `Mint authority: ${mintFig.display}. Freeze authority: ${freezeFig.display}.`,
  ];

  if (info === null) {
    figures.push(unavailableFigure("Websites", src));
    figures.push(unavailableFigure("Description", src));
    lines.push("Websites: data unavailable. Description: data unavailable.");
  } else {
    if (info.websites.length === 0) {
      figures.push(figure("Websites returned", 0, "none returned", src));
      lines.push("Websites: none returned.");
    } else {
      for (const site of info.websites) {
        figures.push(strFigure("Website", site, src));
      }
      lines.push(`Websites returned: ${info.websites.join(", ")}.`);
    }
    const descFig = strFigure("Description", info.description, src);
    figures.push(descFig);
    lines.push(`Description: ${descFig.display}.`);
  }

  return { id: "token-facts", title: "Token facts", lines, figures };
}

function liquiditySection(bundle: TokenBundle): MemoSection {
  const market = bundle.market.value;
  const src = bundle.market.source;
  const figures: Figure[] = [];
  const lines: string[] = [];

  const reserveFig = numFigure("Total reserve (liquidity)", market?.totalReserveUsd, fmtUsd, src);
  const volumeFig = numFigure("24h volume (all pools)", market?.volume24hUsd, fmtUsd, src);
  figures.push(reserveFig, volumeFig);
  lines.push(`Total reserve across returned pools: ${reserveFig.display}.`);
  lines.push(`24h volume across returned pools: ${volumeFig.display}.`);

  if (market === null) {
    figures.push(unavailableFigure("Top pools", src));
    lines.push("Top pools: data unavailable.");
  } else {
    const pools = market.topPools.slice(0, MAX_POOLS_SHOWN);
    figures.push(
      figure("Top pools returned", market.topPools.length, fmtInt(market.topPools.length), src),
    );
    if (pools.length === 0) {
      lines.push("Top pools: none returned.");
    } else {
      if (market.topPools.length > pools.length) {
        figures.push(figure("Top pools shown", pools.length, fmtInt(pools.length), src));
        lines.push(
          `Top pools returned: ${fmtInt(market.topPools.length)} (first ${fmtInt(pools.length)} shown below).`,
        );
      } else {
        lines.push(`Top pools returned: ${fmtInt(market.topPools.length)}.`);
      }
      for (const pool of pools) {
        const age = poolAgeDays(pool, bundle.generatedAt);
        const nameFig = strFigure("Pool name", pool.name, src);
        const dexFig = strFigure("Pool DEX", pool.dexId, src);
        const addrFig = strFigure("Pool address", pool.address, src, shortAddress(pool.address));
        const poolReserveFig = numFigure("Pool reserve", pool.reserveUsd, fmtUsd, src);
        const poolVolumeFig = numFigure("Pool 24h volume", pool.volume24hUsd, fmtUsd, src);
        const createdFig = strFigure("Pool created", pool.poolCreatedAt, src, fmtDate(pool.poolCreatedAt));
        const ageFig =
          age === null
            ? unavailableFigure("Pool age (our computation from pool creation time)", src)
            : figure("Pool age (our computation from pool creation time)", age, fmtDays(age), src);
        figures.push(nameFig, dexFig, addrFig, poolReserveFig, poolVolumeFig, createdFig, ageFig);
        lines.push(
          `Pool ${addrFig.display} (${nameFig.display} on ${dexFig.display}): reserve ${poolReserveFig.display}, 24h volume ${poolVolumeFig.display}, created ${createdFig.display}, age ${ageFig.display}.`,
        );
      }
    }
  }

  // OHLCV summary (computed from the returned points, labeled).
  const ohlcv = bundle.ohlcv.value;
  const oSrc = bundle.ohlcv.source;
  if (ohlcv === null) {
    figures.push(unavailableFigure("OHLCV points", oSrc));
    figures.push(unavailableFigure("OHLCV earliest close", oSrc));
    figures.push(unavailableFigure("OHLCV latest close", oSrc));
    figures.push(unavailableFigure("OHLCV window change (our computation from points)", oSrc));
    lines.push("OHLCV history: data unavailable.");
  } else {
    const points = [...ohlcv.points].sort((a, b) => a.t - b.t);
    const countFig = figure("OHLCV points returned", points.length, fmtInt(points.length), oSrc);
    const poolFig = strFigure("OHLCV pool address", ohlcv.poolAddress, oSrc, shortAddress(ohlcv.poolAddress));
    figures.push(countFig, poolFig);
    if (points.length === 0) {
      figures.push(unavailableFigure("OHLCV earliest close", oSrc));
      figures.push(unavailableFigure("OHLCV latest close", oSrc));
      figures.push(unavailableFigure("OHLCV window change (our computation from points)", oSrc));
      lines.push(`OHLCV pool ${poolFig.display}: no points returned.`);
    } else {
      const first = points[0];
      const last = points[points.length - 1];
      const firstFig = figure("OHLCV earliest close", first.close, fmtPriceUsd(first.close), oSrc);
      const lastFig = figure("OHLCV latest close", last.close, fmtPriceUsd(last.close), oSrc);
      const firstTimeFig = figure(
        "OHLCV earliest point time",
        first.t,
        new Date(first.t * 1000).toISOString().slice(0, 10),
        oSrc,
      );
      const lastTimeFig = figure(
        "OHLCV latest point time",
        last.t,
        new Date(last.t * 1000).toISOString().slice(0, 10),
        oSrc,
      );
      let changeFig: Figure;
      if (points.length >= 2 && first.close !== 0) {
        const pct = round2(((last.close - first.close) / first.close) * 100);
        changeFig = figure(
          "OHLCV window change, earliest to latest close (our computation from points)",
          pct,
          fmtPct(pct, true),
          oSrc,
        );
      } else {
        changeFig = unavailableFigure(
          "OHLCV window change, earliest to latest close (our computation from points)",
          oSrc,
        );
      }
      figures.push(firstFig, lastFig, firstTimeFig, lastTimeFig, changeFig);
      lines.push(
        `OHLCV for pool ${poolFig.display}: ${countFig.display} points from ${firstTimeFig.display} to ${lastTimeFig.display}; earliest close ${firstFig.display}, latest close ${lastFig.display}, window change ${changeFig.display} (our computation from the returned points).`,
      );
    }
  }

  return { id: "liquidity", title: "Liquidity & pools", lines, figures };
}

function holdersSection(bundle: TokenBundle): MemoSection {
  const holders = bundle.holders.value;
  const src = bundle.holders.source;
  const holderCount = pickHolderCount(bundle);
  const figures: Figure[] = [];
  const lines: string[] = [];

  const countFig = numFigure("Holder count", holderCount.value, fmtInt, holderCount.source);
  figures.push(countFig);
  lines.push(`Holder count: ${countFig.display}.`);

  if (holders === null) {
    figures.push(unavailableFigure("Top holders' share of supply (our computation)", src));
    figures.push(unavailableFigure("Top holders", src));
    lines.push("Top holders and concentration: data unavailable.");
    return { id: "holders", title: "Holders", lines, figures };
  }

  const shareFig = numFigure(
    "Top holders' share of supply (our computation: sum of returned top holders)",
    holders.topNSharePct,
    (v) => fmtPct(v),
    src,
  );
  const returnedFig = figure(
    "Top holders returned",
    holders.topHolders.length,
    fmtInt(holders.topHolders.length),
    src,
  );
  figures.push(shareFig, returnedFig);
  lines.push(
    `The returned top holders together hold ${shareFig.display} of supply (our computation: sum of the returned top holders' percentages; ${returnedFig.display} holders returned).`,
  );

  const shown = holders.topHolders.slice(0, MAX_HOLDERS_SHOWN);
  for (const holder of shown) {
    const addrFig = strFigure("Holder address", holder.address, src, shortAddress(holder.address));
    const pctFig = numFigure("Holder share of supply", holder.percentage, (v) => fmtPct(v), src);
    const amountFig = strFigure("Holder amount", holder.amount, src, formatAmount(holder.amount));
    figures.push(addrFig, pctFig, amountFig);
    lines.push(`Holder ${addrFig.display}: ${pctFig.display} of supply, amount ${amountFig.display}.`);
  }
  if (holders.topHolders.length > shown.length) {
    figures.push(figure("Top holders shown", shown.length, fmtInt(shown.length), src));
    lines.push(
      `Further returned holders beyond the first ${fmtInt(shown.length)} shown above are in the raw response.`,
    );
  }

  return { id: "holders", title: "Holders", lines, figures };
}

/** Display-only thousands grouping for integer amount strings. */
function formatAmount(amount: string | null): string {
  if (amount === null) return "data unavailable";
  if (/^\d+$/.test(amount)) {
    return amount.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return amount;
}

function marketSection(bundle: TokenBundle): MemoSection {
  const market = bundle.market.value;
  const src = bundle.market.source;
  const price = pickPriceUsd(bundle);
  const change = pickChange24hPct(bundle);
  const figures: Figure[] = [];
  const lines: string[] = [];

  const priceFig = numFigure("Price", price.value, fmtPriceUsd, price.source);
  const changeFig = numFigure("24h price change", change.value, (v) => fmtPct(v, true), change.source);
  const fdvFig = numFigure("Fully diluted valuation (FDV)", market?.fdvUsd, fmtUsd, src);
  const mcapFig = numFigure("Market cap", market?.marketCapUsd, fmtUsd, src);
  figures.push(priceFig, changeFig, fdvFig, mcapFig);
  lines.push(`Price: ${priceFig.display}. 24h change: ${changeFig.display}.`);
  lines.push(`Market cap: ${mcapFig.display}. Fully diluted valuation (FDV): ${fdvFig.display}.`);

  const comparables = bundle.comparables.value;
  const cSrc = bundle.comparables.source;
  if (comparables === null) {
    figures.push(unavailableFigure("Comparable category", cSrc));
    figures.push(unavailableFigure("Comparable coins", cSrc));
    lines.push("Category comparables: data unavailable.");
  } else {
    const categoryFig = strFigure("Comparable category", comparables.categoryName, cSrc);
    const categoryIdFig = strFigure("Comparable category id", comparables.categoryId, cSrc);
    const coins = comparables.coins.slice(0, MAX_COMPARABLES_SHOWN);
    figures.push(
      categoryFig,
      categoryIdFig,
      figure("Comparable coins returned", comparables.coins.length, fmtInt(comparables.coins.length), cSrc),
    );
    lines.push(`Category: ${categoryFig.display} (${categoryIdFig.display}).`);
    if (coins.length === 0) {
      lines.push("Comparable coins: none returned.");
    } else {
      for (const coin of coins) {
        const nameFig = strFigure("Comparable name", coin.name, cSrc);
        const symbolFig = strFigure("Comparable symbol", coin.symbol, cSrc);
        const coinPriceFig = numFigure("Comparable price", coin.priceUsd, fmtPriceUsd, cSrc);
        const coinMcapFig = numFigure("Comparable market cap", coin.marketCapUsd, fmtUsd, cSrc);
        const coinChangeFig = numFigure("Comparable 24h change", coin.change24hPct, (v) => fmtPct(v, true), cSrc);
        figures.push(nameFig, symbolFig, coinPriceFig, coinMcapFig, coinChangeFig);
        lines.push(
          `${nameFig.display} (${symbolFig.display}): price ${coinPriceFig.display}, market cap ${coinMcapFig.display}, 24h change ${coinChangeFig.display}.`,
        );
      }
    }
  }

  return { id: "market", title: "Market context", lines, figures };
}

function riskSection(bundle: TokenBundle, flags: RiskFlag[], score: number | null): MemoSection {
  const figures: Figure[] = [];
  const lines: string[] = [];

  const scoreFig: Figure =
    score === null
      ? unavailableFigure(SCORE_LABEL, scoreSource(bundle))
      : figure(SCORE_LABEL, score, `${fmtInt(score)} / 100`, scoreSource(bundle));
  figures.push(scoreFig);
  if (score === null) {
    lines.push(
      `${SCORE_LABEL}: data unavailable — fewer than three core data blocks (price, token info, market) returned data, so no score is computed.`,
    );
  } else {
    lines.push(`${SCORE_LABEL}: ${scoreFig.display}.`);
    lines.push(
      "The score starts at the maximum and subtracts for each critical, warning, and info flag below; it is our computation from the CoinGecko data in this memo, not a CoinGecko field.",
    );
  }

  if (flags.length === 0) {
    lines.push("No risk flags were triggered by the available data.");
  } else {
    for (const flag of flags) {
      const severityLabel =
        flag.severity === "ok" ? "OK" : flag.severity.charAt(0).toUpperCase() + flag.severity.slice(1);
      lines.push(`${severityLabel}: ${flag.title} — ${flag.detail}`);
      figures.push(...flag.figures);
    }
  }

  return { id: "risk-flags", title: "Risk flags", lines, figures };
}

function walletSection(bundle: TokenBundle): MemoSection | null {
  if (bundle.walletExposure === null) return null;
  const src = bundle.walletExposure.source;
  const exposure = bundle.walletExposure.value;
  const figures: Figure[] = [];
  const lines: string[] = [];

  if (exposure === null) {
    figures.push(unavailableFigure("Wallet token value", src));
    figures.push(unavailableFigure("Wallet total value", src));
    figures.push(unavailableFigure("Wallet exposure (our computation)", src));
    lines.push("Wallet exposure: data unavailable for the supplied wallet.");
    return { id: "wallet-exposure", title: "Wallet exposure", lines, figures };
  }

  const walletFig = strFigure("Wallet address", exposure.wallet, src, shortAddress(exposure.wallet));
  const tokenValueFig = numFigure("Token value in wallet", exposure.tokenValueUsd, fmtUsd, src);
  const tokenAmountFig = strFigure("Token amount in wallet", exposure.tokenAmount, src, formatAmount(exposure.tokenAmount));
  const totalFig = numFigure("Wallet total value", exposure.walletTotalUsd, fmtUsd, src);
  const exposureFig = numFigure(
    "Wallet exposure to this token (our computation: token value / wallet total)",
    exposure.exposurePct,
    (v) => fmtPct(v),
    src,
  );
  figures.push(walletFig, tokenValueFig, tokenAmountFig, totalFig, exposureFig);
  lines.push(`Wallet ${walletFig.display} holds ${tokenAmountFig.display} of this token, worth ${tokenValueFig.display}.`);
  lines.push(
    `Wallet total across returned balances: ${totalFig.display}. Exposure to this token: ${exposureFig.display} (our computation: token value divided by wallet total).`,
  );

  if (exposure.categoryHoldings.length === 0) {
    lines.push("Other holdings in the same category: none returned.");
  } else {
    for (const holding of exposure.categoryHoldings) {
      const symbolFig = strFigure("Category holding symbol", holding.symbol, src);
      const valueFig = numFigure("Category holding value", holding.valueUsd, fmtUsd, src);
      figures.push(symbolFig, valueFig);
      lines.push(`Same-category holding ${symbolFig.display}: ${valueFig.display}.`);
    }
  }

  if (exposure.pnl === null) {
    figures.push(unavailableFigure("Wallet PnL (realized)", src));
    figures.push(unavailableFigure("Wallet PnL (unrealized)", src));
    lines.push("Wallet PnL for this token: data unavailable.");
  } else {
    const realizedFig = numFigure("Wallet PnL (realized)", exposure.pnl.realizedUsd, fmtUsd, src);
    const unrealizedFig = numFigure("Wallet PnL (unrealized)", exposure.pnl.unrealizedUsd, fmtUsd, src);
    figures.push(realizedFig, unrealizedFig);
    lines.push(`PnL for this token — realized: ${realizedFig.display}; unrealized: ${unrealizedFig.display}.`);
  }

  return { id: "wallet-exposure", title: "Wallet exposure", lines, figures };
}

interface Gap {
  label: string;
  source: TokenBundle["price"]["source"];
  partial: boolean;
}

function collectGaps(bundle: TokenBundle): Gap[] {
  const gaps: Gap[] = [];
  const block = (label: string, sourced: Sourced<unknown>) => {
    if (sourced.value === null) gaps.push({ label, source: sourced.source, partial: false });
  };
  block("Price", bundle.price);
  block("Token info", bundle.info);
  block("Market & pools", bundle.market);
  block("OHLCV history", bundle.ohlcv);
  block("Top holders", bundle.holders);
  block("Category comparables", bundle.comparables);
  if (bundle.walletExposure !== null) block("Wallet exposure", bundle.walletExposure);

  // Partial gaps: blocks that returned data but lack fields the memo/flags need.
  const partial = (label: string, source: Gap["source"]) =>
    gaps.push({ label, source, partial: true });

  const info = bundle.info.value;
  if (info !== null) {
    if (info.gtScore === null) partial("GT Score", bundle.info.source);
    if (info.mintAuthorityLive === null) partial("Mint authority status", bundle.info.source);
    if (info.freezeAuthorityLive === null) partial("Freeze authority status", bundle.info.source);
    if (info.name === null) partial("Token name", bundle.info.source);
    if (info.symbol === null) partial("Token symbol", bundle.info.source);
  }

  const market = bundle.market.value;
  if (market !== null) {
    if (market.totalReserveUsd === null) partial("Total reserve (liquidity)", bundle.market.source);
    if (market.volume24hUsd === null) partial("24h volume (all pools)", bundle.market.source);
    if (market.fdvUsd === null) partial("Fully diluted valuation (FDV)", bundle.market.source);
    if (market.marketCapUsd === null) partial("Market cap", bundle.market.source);
    if (market.topPools.length === 0) partial("Top pools", bundle.market.source);
    else if (oldestPool(bundle) === null)
      partial("Pool creation times (pool age cannot be computed)", bundle.market.source);
  }

  const price = bundle.price.value;
  if (price !== null && price.priceUsd === null && market?.priceUsd == null) {
    partial("Price", bundle.price.source);
  }
  if (pickChange24hPct(bundle).value === null && (price !== null || market !== null)) {
    partial("24h price change", bundle.market.source);
  }

  const holders = bundle.holders.value;
  if (holders !== null) {
    if (holders.topNSharePct === null)
      partial("Top holders' share of supply (concentration cannot be computed)", bundle.holders.source);
    if (holders.topHolders.length === 0) partial("Top holders list", bundle.holders.source);
  }
  if (pickHolderCount(bundle).value === null && (holders !== null || info !== null)) {
    partial("Holder count", bundle.holders.source);
  }

  const ohlcv = bundle.ohlcv.value;
  if (ohlcv !== null && ohlcv.points.length === 0) {
    partial("OHLCV points", bundle.ohlcv.source);
  }

  const exposure = bundle.walletExposure?.value ?? null;
  if (exposure !== null) {
    if (exposure.exposurePct === null)
      partial("Wallet exposure share (cannot be computed)", bundle.walletExposure!.source);
    if (exposure.pnl === null) partial("Wallet PnL", bundle.walletExposure!.source);
  }

  return gaps;
}

function dataGapsSection(bundle: TokenBundle): MemoSection {
  const gaps = collectGaps(bundle);
  const figures: Figure[] = [];
  const lines: string[] = [];

  if (gaps.length === 0) {
    lines.push("No data gaps — every requested block returned the fields this memo uses.");
    return { id: "data-gaps", title: "Data gaps", lines, figures };
  }

  lines.push(
    "The following data was unavailable, so the memo and flags above do not cover it. Nothing was estimated in its place.",
  );
  for (const gap of gaps) {
    figures.push(unavailableFigure(gap.label, gap.source));
    const note = gap.source.note ? ` — source note: ${gap.source.note}` : "";
    lines.push(
      gap.partial
        ? `${gap.label}: data unavailable in the returned response${note}.`
        : `${gap.label}: data unavailable${note}.`,
    );
  }

  return { id: "data-gaps", title: "Data gaps", lines, figures };
}

/* ---------------- buildMemo ---------------- */

export function buildMemo(bundle: TokenBundle): Memo {
  const flags = evaluateFlags(bundle);
  const score = computeOurRiskScore(bundle, flags);

  const sections: MemoSection[] = [
    tokenFactsSection(bundle),
    liquiditySection(bundle),
    holdersSection(bundle),
    marketSection(bundle),
    riskSection(bundle, flags, score),
  ];
  const wallet = walletSection(bundle);
  if (wallet !== null) sections.push(wallet);
  sections.push(dataGapsSection(bundle));

  return {
    id: memoId(bundle),
    tokenAddress: bundle.address,
    tokenName: bundle.info.value?.name ?? null,
    tokenSymbol: bundle.info.value?.symbol ?? null,
    createdAt: new Date().toISOString(),
    verdict: buildVerdict(flags, score),
    ourRiskScore: score,
    flags,
    sections,
    dataMode: deriveDataMode(bundle),
    bundle,
  };
}
