import { env } from "../lib/env.js";

let cache: { at: number; rates: Record<string, number> } | null = null;

/** USD → fiat rate with Xavier's markup applied. USDG is USD-pegged. */
export async function usdRate(fiat: string): Promise<number> {
  if (!cache || Date.now() - cache.at > 60_000) {
    const res = await fetch("https://open.er-api.com/v6/latest/USD");
    if (!res.ok) throw new Error("FX_UNAVAILABLE");
    const json = (await res.json()) as { rates: Record<string, number> };
    cache = { at: Date.now(), rates: json.rates };
  }
  const base = cache.rates[fiat];
  if (!base) throw new Error(`FX_UNSUPPORTED_${fiat}`);
  return base * (1 + env.FX_MARKUP_BPS / 10_000);
}

export const toMinor = (usdg: string, rate: number) => Math.ceil(Number(usdg) * rate * 100);
