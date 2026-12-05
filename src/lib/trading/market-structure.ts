import type { Candle } from "./types";

export type StructureEvent =
  | "BOS_UP"
  | "BOS_DOWN"
  | "CHOCH_UP"
  | "CHOCH_DOWN"
  | "LIQUIDITY_SWEEP_HIGH"
  | "LIQUIDITY_SWEEP_LOW"
  | "NONE";

export type MarketStructure = {
  bias: "up" | "down" | "neutral";
  event: StructureEvent;
  swingHigh: number | null;
  swingLow: number | null;
  swingHighAt: number | null;
  swingLowAt: number | null;
  explanation: string;
};

/**
 * Confirmed-pivot market structure. A pivot is usable only after rightBars
 * subsequent candles have closed, avoiding look-ahead/repainting.
 */
export function analyzeMarketStructure(
  candles: Candle[],
  leftBars = 2,
  rightBars = 2,
): MarketStructure {
  const neutral = (explanation: string): MarketStructure => ({
    bias: "neutral",
    event: "NONE",
    swingHigh: null,
    swingLow: null,
    swingHighAt: null,
    swingLowAt: null,
    explanation,
  });
  if (!Array.isArray(candles) || !Number.isInteger(leftBars) || !Number.isInteger(rightBars) ||
      leftBars < 1 || rightBars < 1 || leftBars > 20 || rightBars > 20) {
    return neutral("Invalid candle input or pivot settings; structure analysis blocked");
  }
  if (candles.length < leftBars + rightBars + 3) return neutral("Not enough candles to confirm market structure");
  let previousTime = -Infinity;
  for (const candle of candles) {
    if (!candle || ![candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite) ||
        candle.t <= previousTime || candle.t < 0 || candle.o <= 0 || candle.h < Math.max(candle.o, candle.c, candle.l) ||
        candle.l > Math.min(candle.o, candle.c, candle.h) || candle.v < 0) {
      return neutral("Invalid OHLCV candle data; structure analysis blocked");
    }
    previousTime = candle.t;
  }

  type Pivot = { index: number; confirmedAt: number; price: number };
  const highs: Pivot[] = [];
  const lows: Pivot[] = [];
  for (let i = leftBars; i < candles.length - rightBars; i++) {
    const candidate = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (candles[j]!.h >= candidate.h) isHigh = false;
      if (candles[j]!.l <= candidate.l) isLow = false;
    }
    if (isHigh) highs.push({ index: i, confirmedAt: i + rightBars, price: candidate.h });
    if (isLow) lows.push({ index: i, confirmedAt: i + rightBars, price: candidate.l });
  }

  let bias: MarketStructure["bias"] = "neutral";
  let lastEvent: StructureEvent = "NONE";
  let explanation = "No confirmed break or liquidity sweep on the latest candle";
  let lastHigh: Pivot | undefined;
  let lastLow: Pivot | undefined;
  let brokenHighIndex = -1;
  let brokenLowIndex = -1;

  for (let i = leftBars + rightBars + 1; i < candles.length; i++) {
    const highPivot = highs.filter((pivot) => pivot.confirmedAt < i).at(-1);
    const lowPivot = lows.filter((pivot) => pivot.confirmedAt < i).at(-1);
    if (highPivot && highPivot.index !== lastHigh?.index) {
      lastHigh = highPivot;
      brokenHighIndex = -1;
    }
    if (lowPivot && lowPivot.index !== lastLow?.index) {
      lastLow = lowPivot;
      brokenLowIndex = -1;
    }
    const current = candles[i]!;
    const previous = candles[i - 1]!;
    let event: StructureEvent = "NONE";
    let why = "";

    if (lastHigh && current.c > lastHigh.price && previous.c <= lastHigh.price && brokenHighIndex !== lastHigh.index) {
      event = bias === "down" ? "CHOCH_UP" : "BOS_UP";
      brokenHighIndex = lastHigh.index;
      bias = "up";
      why = `${event}: candle close broke confirmed swing high ${lastHigh.price}`;
    } else if (lastLow && current.c < lastLow.price && previous.c >= lastLow.price && brokenLowIndex !== lastLow.index) {
      event = bias === "up" ? "CHOCH_DOWN" : "BOS_DOWN";
      brokenLowIndex = lastLow.index;
      bias = "down";
      why = `${event}: candle close broke confirmed swing low ${lastLow.price}`;
    } else if (lastHigh && current.h > lastHigh.price && current.c <= lastHigh.price && previous.h <= lastHigh.price) {
      event = "LIQUIDITY_SWEEP_HIGH";
      why = `Liquidity sweep above swing high ${lastHigh.price}; candle closed back below`;
    } else if (lastLow && current.l < lastLow.price && current.c >= lastLow.price && previous.l >= lastLow.price) {
      event = "LIQUIDITY_SWEEP_LOW";
      why = `Liquidity sweep below swing low ${lastLow.price}; candle closed back above`;
    }

    if (i === candles.length - 1) {
      lastEvent = event;
      if (why) explanation = why;
    }
  }

  return {
    bias,
    event: lastEvent,
    swingHigh: lastHigh?.price ?? null,
    swingLow: lastLow?.price ?? null,
    swingHighAt: lastHigh ? candles[lastHigh.index]!.t : null,
    swingLowAt: lastLow ? candles[lastLow.index]!.t : null,
    explanation,
  };
}
