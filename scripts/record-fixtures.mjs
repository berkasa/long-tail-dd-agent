#!/usr/bin/env node
/**
 * Records REAL keyless CoinGecko public-API responses into fixtures/.
 *
 * Recordable keyless (public base, no API key):
 *   - GET /search?query=<ticker>            -> search--<query>.json
 *   - GET /coins/categories                 -> categories.json
 *   - GET /coins/{id} (detail, platforms)   -> coin--<id>.json
 *   - GET /coins/markets?category=<id>      -> markets--<category>.json
 *
 * Onchain endpoints return 401 without an API key, so their fixtures are
 * static schema samples transcribed from the official CoinGecko docs
 * examples (token-info--*, token-market--*, token-price--*, ohlcv--*,
 * top-holders--*, onchain-search--*, wallet-balances--*, wallet-pnl--*).
 * This script NEVER writes or overwrites those files.
 *
 * Usage: node scripts/record-fixtures.mjs
 */
import { writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDir = join(root, "fixtures");
const PUBLIC_BASE = "https://api.coingecko.com/api/v3";

/** Demo tickers whose Solana mints we verify from the live responses. */
const DEMO_QUERIES = ["BONK", "JUP", "SOL"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

async function fetchJson(path, attempt = 0) {
  const url = `${PUBLIC_BASE}${path}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* keep null */
  }
  if (res.status === 429 && attempt < 3) {
    const waitMs = 15000 * (attempt + 1);
    console.log(`  HTTP 429 on ${path}; waiting ${waitMs / 1000}s before retry ${attempt + 1}/3`);
    await sleep(waitMs);
    return fetchJson(path, attempt + 1);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${path}: ${text.slice(0, 200)}`);
  }
  return json;
}

async function record(slug, path) {
  console.log(`GET ${path}`);
  const response = await fetchJson(path);
  const file = {
    recordedAt: new Date().toISOString(),
    note: `recorded live from public CoinGecko API (keyless) GET ${path}`,
    response,
  };
  await writeFile(join(fixturesDir, `${slug}.json`), JSON.stringify(file, null, 2) + "\n", "utf8");
  console.log(`  -> fixtures/${slug}.json`);
  await sleep(1500); // keyless rate-limit politeness
  return response;
}

/** Pick the coin whose symbol matches the query exactly (else first coin). */
function pickCoin(searchResponse, query) {
  const coins = Array.isArray(searchResponse?.coins) ? searchResponse.coins : [];
  const q = query.toLowerCase();
  return (
    coins.find((c) => String(c.symbol ?? "").toLowerCase() === q) ??
    coins.find((c) => String(c.name ?? "").toLowerCase() === q) ??
    coins[0] ??
    null
  );
}

function solanaAddressOf(coinDetail) {
  const platforms = coinDetail?.platforms ?? {};
  const direct = platforms.solana;
  if (typeof direct === "string" && direct) return direct;
  const detailed = coinDetail?.detail_platforms?.solana?.contract_address;
  return typeof detailed === "string" && detailed ? detailed : null;
}

/**
 * Category for comparables: first category (in coin-detail order) that maps
 * to an id in /coins/categories, preferring thematic categories over
 * chain-ecosystem / portfolio / index buckets (which make poor comparables).
 * Mirrors pickCategory() in src/coingecko.ts — keep the two in sync.
 */
function firstMappableCategory(coinDetail, categories) {
  const byName = new Map(categories.map((c) => [String(c.name ?? "").toLowerCase(), c]));
  const byId = new Map(categories.map((c) => [String(c.id ?? ""), c]));
  const raw = Array.isArray(coinDetail?.categories) ? coinDetail.categories : [];
  const mappable = [];
  for (const entry of raw) {
    let hit = null;
    if (typeof entry === "string") {
      hit = byName.get(entry.toLowerCase()) ?? byId.get(entry) ?? null;
    } else if (entry && typeof entry === "object") {
      hit = byId.get(String(entry.id ?? "")) ?? byName.get(String(entry.name ?? "").toLowerCase()) ?? null;
    }
    if (hit && !mappable.some((c) => c.id === hit.id)) mappable.push(hit);
  }
  const thematic = mappable.find((c) => !/ecosystem|portfolio|index|holdings/i.test(`${c.id} ${c.name}`));
  return thematic ?? mappable[0] ?? null;
}

async function main() {
  await mkdir(fixturesDir, { recursive: true });

  const categories = await record("categories", "/coins/categories");
  const categoryList = Array.isArray(categories) ? categories : [];

  const recordedCategories = new Set();
  const verified = [];

  for (const query of DEMO_QUERIES) {
    const search = await record(`search--${slugify(query)}`, `/search?query=${encodeURIComponent(query)}`);
    const coin = pickCoin(search, query);
    if (!coin?.id) {
      console.log(`  !! no coin found for query ${query}; skipping coin detail`);
      continue;
    }
    console.log(`  picked coin id=${coin.id} symbol=${coin.symbol} name=${coin.name}`);

    const detail = await record(
      `coin--${slugify(coin.id)}`,
      `/coins/${encodeURIComponent(coin.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
    );
    const address = solanaAddressOf(detail);
    console.log(`  verified Solana address for ${query}: ${address ?? "(none in platforms)"}`);
    verified.push({ query, coinId: coin.id, address });

    const category = firstMappableCategory(detail, categoryList);
    if (category && !recordedCategories.has(category.id)) {
      recordedCategories.add(category.id);
      await record(
        `markets--${slugify(category.id)}`,
        `/coins/markets?vs_currency=usd&category=${encodeURIComponent(category.id)}&order=market_cap_desc&per_page=8&page=1&sparkline=false`,
      );
    } else if (!category) {
      console.log(`  !! no mappable category for ${coin.id}; comparables will be unavailable in fixture mode`);
    }
  }

  // Wrapped SOL: the native 'solana' coin has no platforms.solana mint, so
  // ticker SOL resolves to the wSOL mint via onchain search. Record the
  // wrapped-solana coin detail too (verifies the wSOL mint + comparables).
  for (const extraId of ["wrapped-solana"]) {
    const detail = await record(
      `coin--${slugify(extraId)}`,
      `/coins/${encodeURIComponent(extraId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
    );
    const address = solanaAddressOf(detail);
    console.log(`  verified Solana address for ${extraId}: ${address ?? "(none in platforms)"}`);
    verified.push({ query: extraId, coinId: extraId, address });
    const category = firstMappableCategory(detail, categoryList);
    if (category && !recordedCategories.has(category.id)) {
      recordedCategories.add(category.id);
      await record(
        `markets--${slugify(category.id)}`,
        `/coins/markets?vs_currency=usd&category=${encodeURIComponent(category.id)}&order=market_cap_desc&per_page=8&page=1&sparkline=false`,
      );
    }
  }

  console.log("\nVerified demo tokens (from live /search + /coins/{id} platforms.solana):");
  for (const v of verified) console.log(`  ${v.query}: coin=${v.coinId} solana=${v.address}`);
  console.log("\nDone. Onchain docs-sample fixtures were not touched.");
}

main().catch((err) => {
  console.error(`record-fixtures failed: ${err.message}`);
  process.exit(1);
});
