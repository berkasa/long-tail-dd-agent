import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Minimal .env loader (no dependency). Real env vars win over .env values. */
function loadDotEnv(): void {
  const path = join(root, ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    if (process.env[key] === undefined) process.env[key] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadDotEnv();

export const config = {
  root,
  port: Number(process.env.PORT ?? 4173),
  apiKey: (process.env.COINGECKO_API_KEY ?? "").trim(),
  fixtureMode: process.env.FIXTURE_MODE === "1" || !(process.env.COINGECKO_API_KEY ?? "").trim(),
  proBase: "https://pro-api.coingecko.com/api/v3",
  publicBase: "https://api.coingecko.com/api/v3",
  watchIntervalMinutes: Number(process.env.WATCH_INTERVAL_MINUTES ?? 30),
  dataDir: join(root, "data"),
  fixturesDir: join(root, "fixtures"),
  publicDir: join(root, "public"),
  cacheTtlMs: 60_000,
};
