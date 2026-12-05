import { atr, ema } from "./indicators";
import type { Candle } from "./types";

export type MarketRegime = {
  state: "trend_up" | "trend_down" | "range" | "high_volatility" | "insufficient_data";
  atrPct: number;
  emaSeparationPct: number;
  slowEmaSlopePct: number;
};

/** Classifies only from the supplied closed candles; it never looks ahead. */
export function detectMarketRegime(
  candles: Candle[],
  atrPeriod = 14,
  fastPeriod = 12,
  slowPeriod = 26,
): MarketRegime {
  const unavailable: MarketRegime = { state: "insufficient_data", atrPct: 0, emaSeparationPct: 0, slowEmaSlopePct: 0 };
  if (!Array.isArray(candles) || !Number.isInteger(atrPeriod) || atrPeriod < 2 ||
      !Number.isInteger(fastPeriod) || fastPeriod < 2 || !Number.isInteger(slowPeriod) || slowPeriod <= fastPeriod ||
      candles.length < Math.max(slowPeriod + 6, atrPeriod + 2)) return unavailable;
  const last = candles[candles.length - 1];
  if (!last || ![last.c, last.h, last.l].every(Number.isFinite) || last.c <= 0) return unavailable;
  const atrValues = atr(candles, atrPeriod);
  const fast = ema(candles.map((c) => c.c), fastPeriod);
  const slow = ema(candles.map((c) => c.c), slowPeriod);
  const i = candles.length - 1;
  const a = atrValues[i];
  const f = fast[i];
  const s = slow[i];
  const priorSlow = slow[i - 5];
  if ([a, f, s, priorSlow].some((v) => v == null || !Number.isFinite(v))) return unavailable;
  const atrPct = (a! / last.c) * 100;
  const emaSeparationPct = (Math.abs(f! - s!) / last.c) * 100;
  const slowEmaSlopePct = ((s! - priorSlow!) / priorSlow!) * 100;
  if (![atrPct, emaSeparationPct, slowEmaSlopePct].every(Number.isFinite) || priorSlow! <= 0) return unavailable;
  if (atrPct >= 2.5) return { state: "high_volatility", atrPct, emaSeparationPct, slowEmaSlopePct };
  if (emaSeparationPct >= 0.3 && Math.abs(slowEmaSlopePct) >= 0.12) {
    return { state: slowEmaSlopePct > 0 ? "trend_up" : "trend_down", atrPct, emaSeparationPct, slowEmaSlopePct };
  }
  return { state: "range", atrPct, emaSeparationPct, slowEmaSlopePct };
}
