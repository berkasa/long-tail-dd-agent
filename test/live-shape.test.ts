import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMemo } from "../src/memo.js";
import { renderMemoPage } from "../src/render.js";
import { riskyBundle } from "./helpers.js";

/**
 * Live-shape regression (verified against the real CoinGecko API,
 * 12 Dec 2026): the top_holders response carries only
 * { last_updated_at, holders[] } — no holder count. The count lives in
 * token info (holders.count). The holders section must fall back to the
 * info count (labeled) instead of printing "data unavailable".
 */
test("live shape: holders section uses token-info holder count when top_holders has none", () => {
  const bundle = riskyBundle();
  // Live shape: top_holders parsed with holderCount null, info carries it.
  bundle.holders.value = { ...bundle.holders.value!, holderCount: null };
  bundle.info.value = { ...bundle.info.value!, holderCount: 1_015_312 };

  const html = renderMemoPage(buildMemo(bundle));
  assert.ok(
    !html.includes("holder count: data unavailable"),
    "holders section must not claim the holder count is unavailable when token info provides it",
  );
  assert.match(html, /holder count: 1,015,312 \(from token info\)/);
});

test("live shape: holder count stays data-unavailable when neither source has it", () => {
  const bundle = riskyBundle();
  bundle.holders.value = { ...bundle.holders.value!, holderCount: null };
  bundle.info.value = { ...bundle.info.value!, holderCount: null };

  const html = renderMemoPage(buildMemo(bundle));
  assert.match(html, /holder count: data unavailable/);
});
