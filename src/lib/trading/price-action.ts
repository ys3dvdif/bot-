import type { Candle } from "./types";

export type PriceZone = {
  side: "bullish" | "bearish";
  low: number;
  high: number;
  formedAt: number;
  ageCandles: number;
  definition: string;
};

export type PriceActionAnalysis = {
  orderBlock: PriceZone | null;
  fairValueGap: PriceZone | null;
  explanation: string;
};

/**
 * Heuristic price-action zones from closed OHLCV candles.
 * Order block: final opposite-colour candle before a close-confirmed break
 * of a confirmed fractal swing. Zone uses the full source candle range.
 * FVG: three-candle non-overlap. A zone is considered filled once price
 * trades through its far boundary. These are chart heuristics, not order-flow data.
 */
export function analyzePriceAction(candles: Candle[], leftBars = 2, rightBars = 2): PriceActionAnalysis {
  const neutral = (explanation: string): PriceActionAnalysis => ({
    orderBlock: null,
    fairValueGap: null,
    explanation,
  });
  if (!Array.isArray(candles) || !Number.isInteger(leftBars) || !Number.isInteger(rightBars) ||
      leftBars < 1 || rightBars < 1 || leftBars > 20 || rightBars > 20) {
    return neutral("Invalid candle input or pivot settings; price-action zones blocked");
  }
  if (candles.length < Math.max(5, leftBars + rightBars + 3)) {
    return neutral("Not enough closed candles to identify price-action zones");
  }
  let previousTime = -1;
  for (const c of candles) {
    if (!c || ![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite) ||
        c.t <= previousTime || c.t < 0 || c.o <= 0 || c.l <= 0 ||
        c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c, c.h) || c.v < 0) {
      return neutral("Invalid OHLCV candle data; price-action zones blocked");
    }
    previousTime = c.t;
  }

  const pivots: Array<{ index: number; type: "high" | "low"; price: number; confirmedAt: number }> = [];
  for (let i = leftBars; i < candles.length - rightBars; i++) {
    let high = true;
    let low = true;
    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (candles[j]!.h >= candles[i]!.h) high = false;
      if (candles[j]!.l <= candles[i]!.l) low = false;
    }
    if (high) pivots.push({ index: i, type: "high", price: candles[i]!.h, confirmedAt: i + rightBars });
    if (low) pivots.push({ index: i, type: "low", price: candles[i]!.l, confirmedAt: i + rightBars });
  }

  let orderBlock: PriceZone | null = null;
  for (let p = pivots.length - 1; p >= 0 && !orderBlock; p--) {
    const pivot = pivots[p]!;
    for (let breakAt = pivot.confirmedAt + 1; breakAt < candles.length; breakAt++) {
      const broken = pivot.type === "high"
        ? candles[breakAt]!.c > pivot.price && candles[breakAt - 1]!.c <= pivot.price
        : candles[breakAt]!.c < pivot.price && candles[breakAt - 1]!.c >= pivot.price;
      if (!broken) continue;
      const bullish = pivot.type === "high";
      let origin = -1;
      for (let i = breakAt - 1; i > pivot.index; i--) {
        const c = candles[i]!;
        if (bullish ? c.c < c.o : c.c > c.o) { origin = i; break; }
      }
      if (origin < 0) break;
      const source = candles[origin]!;
      const invalidated = candles.slice(breakAt + 1).some((c) => bullish ? c.c < source.l : c.c > source.h);
      if (!invalidated) {
        orderBlock = {
          side: bullish ? "bullish" : "bearish",
          low: source.l,
          high: source.h,
          formedAt: source.t,
          ageCandles: candles.length - 1 - origin,
          definition: "Last opposite-colour candle before a confirmed swing break",
        };
      }
      break;
    }
  }

  let fairValueGap: PriceZone | null = null;
  for (let i = candles.length - 2; i >= 2; i--) {
    const first = candles[i - 2]!;
    const third = candles[i]!;
    if (third.l > first.h) {
      const low = first.h;
      const high = third.l;
      const filled = candles.slice(i + 1).some((c) => c.l <= low);
      if (!filled) {
        fairValueGap = {
          side: "bullish", low, high, formedAt: third.t,
          ageCandles: candles.length - 1 - i,
          definition: "Three-candle bullish imbalance; not yet fully filled",
        };
        break;
      }
    }
    if (third.h < first.l) {
      const low = third.h;
      const high = first.l;
      const filled = candles.slice(i + 1).some((c) => c.h >= high);
      if (!filled) {
        fairValueGap = {
          side: "bearish", low, high, formedAt: third.t,
          ageCandles: candles.length - 1 - i,
          definition: "Three-candle bearish imbalance; not yet fully filled",
        };
        break;
      }
    }
  }

  return {
    orderBlock,
    fairValueGap,
    explanation: "Zones use closed candles and deterministic heuristic definitions; they do not prove institutional orders or predict a reaction.",
  };
}
