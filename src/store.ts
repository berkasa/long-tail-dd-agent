/**
 * JSON-file persistence for memos and watches.
 *
 * Files live under config.dataDir (memos.json, watches.json). Writes are
 * atomic-ish: serialize to a temp file in the same directory, then rename
 * over the target. Missing or corrupt files are tolerated by starting
 * empty — a broken store must never crash the agent.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import type { Memo, WatchEntry } from "./types.js";

const MEMOS_FILE = "memos.json";
const WATCHES_FILE = "watches.json";

function newId(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}

function loadArray<T extends { id: string }>(file: string): T[] {
  const path = join(config.dataDir, file);
  try {
    if (!existsSync(path)) return [];
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is T =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as { id?: unknown }).id === "string",
    );
  } catch {
    return [];
  }
}

function saveArray<T>(file: string, items: T[]): void {
  mkdirSync(config.dataDir, { recursive: true });
  const target = join(config.dataDir, file);
  const tmp = join(
    config.dataDir,
    `.tmp-${basename(file)}-${process.pid}-${randomBytes(4).toString("hex")}`,
  );
  writeFileSync(tmp, JSON.stringify(items, null, 2), "utf8");
  renameSync(tmp, target);
}

/* ---------------- Memos ---------------- */

export function saveMemo(memo: Memo): void {
  const memos = loadArray<Memo>(MEMOS_FILE);
  const idx = memos.findIndex((m) => m.id === memo.id);
  if (idx >= 0) memos[idx] = memo;
  else memos.push(memo);
  saveArray(MEMOS_FILE, memos);
}

export function getMemo(id: string): Memo | null {
  return loadArray<Memo>(MEMOS_FILE).find((m) => m.id === id) ?? null;
}

export function listMemos(limit?: number): Memo[] {
  const memos = loadArray<Memo>(MEMOS_FILE).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  if (limit === undefined || !Number.isFinite(limit) || limit < 0) return memos;
  return memos.slice(0, Math.floor(limit));
}

/* ---------------- Watches ---------------- */

export function addWatch(input: {
  tokenAddress: string;
  wallet?: string | null;
  label?: string | null;
}): WatchEntry {
  const tokenAddress = input.tokenAddress.trim();
  if (!tokenAddress) throw new Error("tokenAddress is required");
  const entry: WatchEntry = {
    id: newId("watch"),
    tokenAddress,
    wallet: input.wallet?.trim() ? input.wallet.trim() : null,
    label: input.label?.trim() ? input.label.trim() : null,
    createdAt: new Date().toISOString(),
    lastCheckedAt: null,
    lastSnapshot: null,
    alerts: [],
  };
  const watches = loadArray<WatchEntry>(WATCHES_FILE);
  watches.push(entry);
  saveArray(WATCHES_FILE, watches);
  return entry;
}

export function listWatches(): WatchEntry[] {
  return loadArray<WatchEntry>(WATCHES_FILE);
}

export function getWatch(id: string): WatchEntry | null {
  return loadArray<WatchEntry>(WATCHES_FILE).find((w) => w.id === id) ?? null;
}

export function updateWatch(entry: WatchEntry): void {
  const watches = loadArray<WatchEntry>(WATCHES_FILE);
  const idx = watches.findIndex((w) => w.id === entry.id);
  if (idx >= 0) watches[idx] = entry;
  else watches.push(entry);
  saveArray(WATCHES_FILE, watches);
}

export function removeWatch(id: string): boolean {
  const watches = loadArray<WatchEntry>(WATCHES_FILE);
  const next = watches.filter((w) => w.id !== id);
  if (next.length === watches.length) return false;
  saveArray(WATCHES_FILE, next);
  return true;
}
