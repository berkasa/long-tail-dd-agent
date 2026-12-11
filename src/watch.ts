/**
 * Watchlist checker: re-fetches a token bundle, compares it against the
 * watch's last snapshot, and records alerts for material changes.
 *
 * Alert thresholds (our heuristics, applied to CoinGecko data):
 *  - price_move:     |price change since last check| >= 20%
 *  - liquidity_drop: total reserve down >= 30% since last check
 *  - holder_change:  holder count changed >= 10% since last check
 *  - new_flag:       a risk flag id appears that was not in the last snapshot
 *  - flag_cleared:   a risk flag id from the last snapshot no longer appears
 * "ok"-severity flags are excluded from snapshot flag ids so a healthy-
 * liquidity toggle does not double-report alongside the real flag change.
 */

import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { fetchTokenBundle } from "./coingecko.js";
import { getWatch, listWatches, updateWatch } from "./store.js";
import {
  evaluateFlags,
  fmtInt,
  fmtPct,
  fmtPriceUsd,
  fmtUsd,
  pickHolderCount,
  pickPriceUsd,
  round2,
} from "./risk.js";
import type { TokenBundle, WatchAlert, WatchEntry, WatchSnapshot } from "./types.js";

export const WATCH_THRESHOLDS = {
  priceMovePct: 20,
  liquidityDropPct: 30,
  holderChangePct: 10,
} as const;

const MAX_ALERTS_KEPT = 100;

function newAlertId(): string {
  return `alert-${randomBytes(6).toString("hex")}`;
}

export function snapshotFromBundle(bundle: TokenBundle): WatchSnapshot {
  const flags = evaluateFlags(bundle);
  return {
    priceUsd: pickPriceUsd(bundle).value,
    totalReserveUsd: bundle.market.value?.totalReserveUsd ?? null,
    holderCount: pickHolderCount(bundle).value,
    gtScore: bundle.info.value?.gtScore ?? null,
    flagIds: flags.filter((f) => f.severity !== "ok").map((f) => f.id),
    checkedAt: bundle.generatedAt,
  };
}

function pctChange(prev: number, next: number): number | null {
  if (!Number.isFinite(prev) || !Number.isFinite(next) || prev === 0) return null;
  return round2(((next - prev) / Math.abs(prev)) * 100);
}

function humanizeFlagId(id: string): string {
  return id.replace(/_/g, " ");
}

export async function checkWatch(entry: WatchEntry): Promise<WatchAlert[]> {
  // Refresh from the store so concurrent alert appends are not clobbered.
  const base = getWatch(entry.id) ?? entry;

  const bundle = await fetchTokenBundle(base.tokenAddress, base.wallet);
  const next = snapshotFromBundle(bundle);
  const prev = base.lastSnapshot;
  const now = new Date().toISOString();

  const alerts: WatchAlert[] = [];
  const push = (kind: WatchAlert["kind"], message: string) =>
    alerts.push({ id: newAlertId(), at: now, kind, message });

  if (prev !== null) {
    // Price move.
    if (prev.priceUsd !== null && next.priceUsd !== null) {
      const pct = pctChange(prev.priceUsd, next.priceUsd);
      if (pct !== null && Math.abs(pct) >= WATCH_THRESHOLDS.priceMovePct) {
        push(
          "price_move",
          `Price moved ${fmtPct(pct, true)} since the last check (${fmtPriceUsd(prev.priceUsd)} → ${fmtPriceUsd(next.priceUsd)}).`,
        );
      }
    }

    // Liquidity drop.
    if (prev.totalReserveUsd !== null && next.totalReserveUsd !== null && prev.totalReserveUsd > 0) {
      const pct = pctChange(prev.totalReserveUsd, next.totalReserveUsd);
      if (pct !== null && pct <= -WATCH_THRESHOLDS.liquidityDropPct) {
        push(
          "liquidity_drop",
          `Total reserve dropped ${fmtPct(Math.abs(pct))} since the last check (${fmtUsd(prev.totalReserveUsd)} → ${fmtUsd(next.totalReserveUsd)}).`,
        );
      }
    }

    // Holder count change.
    if (prev.holderCount !== null && next.holderCount !== null) {
      const pct = pctChange(prev.holderCount, next.holderCount);
      if (pct !== null && Math.abs(pct) >= WATCH_THRESHOLDS.holderChangePct) {
        push(
          "holder_change",
          `Holder count changed ${fmtPct(pct, true)} since the last check (${fmtInt(prev.holderCount)} → ${fmtInt(next.holderCount)}).`,
        );
      }
    }

    // Flag appearance / clearing.
    const prevIds = new Set(prev.flagIds);
    const nextIds = new Set(next.flagIds);
    const freshFlags = evaluateFlags(bundle);
    for (const flag of freshFlags) {
      if (flag.severity === "ok") continue;
      if (!prevIds.has(flag.id)) {
        push("new_flag", `New risk flag: ${flag.title} (${flag.severity}). ${flag.detail}`);
      }
    }
    for (const id of prev.flagIds) {
      if (!nextIds.has(id)) {
        push("flag_cleared", `Risk flag cleared: ${humanizeFlagId(id)}.`);
      }
    }
  }

  base.lastSnapshot = next;
  base.lastCheckedAt = now;
  base.alerts = [...base.alerts, ...alerts].slice(-MAX_ALERTS_KEPT);
  updateWatch(base);

  // Keep the caller's entry in sync with what was persisted.
  if (base !== entry) {
    entry.lastSnapshot = base.lastSnapshot;
    entry.lastCheckedAt = base.lastCheckedAt;
    entry.alerts = base.alerts;
  }

  return alerts;
}

/* ---------------- Background watcher ---------------- */

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const watches = listWatches();
    for (const watch of watches) {
      try {
        await checkWatch(watch);
      } catch (err) {
        console.error(`[watcher] check failed for watch ${watch.id} (${watch.tokenAddress}):`, err);
      }
    }
  } catch (err) {
    console.error("[watcher] tick failed:", err);
  } finally {
    ticking = false;
  }
}

export function startWatcher(): void {
  if (timer !== null) return;
  const minutes =
    Number.isFinite(config.watchIntervalMinutes) && config.watchIntervalMinutes > 0
      ? config.watchIntervalMinutes
      : 30;
  timer = setInterval(() => {
    void tick();
  }, minutes * 60_000);
  timer.unref();
}

export function stopWatcher(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}
