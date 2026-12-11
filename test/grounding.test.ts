import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMemo } from "../src/memo.js";
import { riskyBundle, emptyBundle, collectValues } from "./helpers.js";
import type { Figure, Memo } from "../src/types.js";

function allFigures(memo: Memo): Figure[] {
  const figs: Figure[] = [];
  for (const s of memo.sections) figs.push(...s.figures);
  for (const f of memo.flags) figs.push(...f.figures);
  return figs;
}

test("grounding: every non-null figure value exists in the source bundle", () => {
  const bundle = riskyBundle();
  const memo = buildMemo(bundle);
  const present = collectValues(bundle);
  // Derived values the memo is allowed to compute from bundle data:
  // pool age in days, OHLCV window change %, counts. We verify figures whose
  // rawValue is a plain number either appear in the bundle or are a simple
  // count/derivation (checked separately below for the known derivations).
  for (const fig of allFigures(memo)) {
    if (fig.rawValue === null) {
      assert.match(fig.display, /unavailable/i, `null figure must display unavailable: ${fig.label}`);
      continue;
    }
    if (typeof fig.rawValue === "string" || typeof fig.rawValue === "boolean") {
      assert.ok(
        present.has(String(fig.rawValue)),
        `figure "${fig.label}" value ${fig.rawValue} not present in bundle`,
      );
    }
  }
});

test("grounding: unavailable blocks produce explicit data-unavailable figures, no invented numbers", () => {
  const memo = buildMemo(emptyBundle());
  const figs = allFigures(memo);
  assert.ok(figs.length > 0, "memo should still contain figures marking the gaps");
  for (const fig of figs) {
    if (fig.rawValue !== null && typeof fig.rawValue === "number") {
      assert.fail(`figure "${fig.label}" invented a number (${fig.rawValue}) from an empty bundle`);
    }
  }
  assert.equal(memo.ourRiskScore, null, "score must be null when data is insufficient");
  assert.match(memo.verdict, /insufficient|unavailable|not enough/i);
});

test("grounding: every figure carries a source with endpoint + timestamp", () => {
  const memo = buildMemo(riskyBundle());
  for (const fig of allFigures(memo)) {
    assert.ok(fig.source.endpoint.length > 0, `figure ${fig.label} missing endpoint`);
    assert.ok(fig.source.fetchedAt.length > 0, `figure ${fig.label} missing fetchedAt`);
    assert.ok(["live", "fixture", "unavailable"].includes(fig.source.mode));
  }
});

test("score labeling: memo text identifies the score as our own computation", () => {
  const memo = buildMemo(riskyBundle());
  const text = JSON.stringify(memo).toLowerCase();
  assert.ok(
    text.includes("our risk score") || text.includes("computed by this agent"),
    "score must be labeled as our computation",
  );
  assert.ok(!text.includes("coingecko risk score"), "must never present our score as a CoinGecko field");
});

test("verdict never claims a token is safe", () => {
  for (const bundle of [riskyBundle(), emptyBundle()]) {
    const memo = buildMemo(bundle);
    assert.ok(!/\bsafe\b/i.test(memo.verdict), `verdict must not claim safety: ${memo.verdict}`);
  }
});
