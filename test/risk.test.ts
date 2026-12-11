import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateFlags, computeOurRiskScore } from "../src/risk.js";
import { riskyBundle, emptyBundle } from "./helpers.js";

test("risky bundle triggers the expected critical/warning flags", () => {
  const flags = evaluateFlags(riskyBundle());
  const ids = new Set(flags.map((f) => f.id));
  for (const expected of [
    "mint_authority_live",
    "freeze_authority_live",
    "thin_liquidity",
    "low_gt_score",
    "holder_concentration",
    "few_holders",
    "young_pool",
    "volume_liquidity_divergence",
    "sharp_price_move",
    "wallet_overexposure",
  ]) {
    assert.ok(ids.has(expected), `expected flag ${expected}, got: ${[...ids].join(", ")}`);
  }
  const mint = flags.find((f) => f.id === "mint_authority_live");
  assert.equal(mint?.severity, "critical");
  const liq = flags.find((f) => f.id === "thin_liquidity");
  assert.equal(liq?.severity, "critical", "$4,500 reserve must be critical");
});

test("flags carry the figures that triggered them", () => {
  for (const flag of evaluateFlags(riskyBundle())) {
    assert.ok(flag.figures.length > 0, `flag ${flag.id} has no figures`);
    for (const fig of flag.figures) assert.ok(fig.source.endpoint.length > 0);
  }
});

test("empty bundle produces no data-dependent flags", () => {
  const flags = evaluateFlags(emptyBundle());
  const dataFlags = flags.filter((f) => f.severity !== "info");
  assert.equal(dataFlags.length, 0, `expected no warning/critical flags, got ${JSON.stringify(flags)}`);
});

test("our risk score: heavily flagged token scores low; empty bundle scores null", () => {
  const bundle = riskyBundle();
  const score = computeOurRiskScore(bundle, evaluateFlags(bundle));
  assert.ok(score !== null && score <= 25, `expected low score, got ${score}`);
  assert.equal(computeOurRiskScore(emptyBundle(), evaluateFlags(emptyBundle())), null);
});
