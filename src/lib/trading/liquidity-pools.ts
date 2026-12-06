import type { Candle } from "./types";

export type LiquidityPool = {
  side: "buy-side" | "sell-side";
  level: number;
  touches: number;
  firstSeenAt: number;
  lastSeenAt: number;
  swept: boolean;
};

export type LiquidityPoolsAnalysis = {
  buySide: LiquidityPool[];
  sellSide: LiquidityPool[];
  tolerancePct: number;
  explanation: string;
};

/** Clusters confirmed fractal highs/lows into equal-level liquidity areas. */
export function analyzeLiquidityPools(candles: Candle[], tolerancePct = 0.001, leftBars = 2, rightBars = 2): LiquidityPoolsAnalysis {
  const empty = (explanation: string): LiquidityPoolsAnalysis => ({ buySide: [], sellSide: [], tolerancePct, explanation });
  if (!Array.isArray(candles) || !Number.isFinite(tolerancePct) || tolerancePct <= 0 || tolerancePct > 0.02 ||
      !Number.isInteger(leftBars) || !Number.isInteger(rightBars) || leftBars < 1 || rightBars < 1 || leftBars > 20 || rightBars > 20) {
    return empty("Invalid candle input or liquidity-pool settings; analysis blocked");
  }
  let lastTime = -1;
  for (const c of candles) {
    if (!c || ![c.t,c.o,c.h,c.l,c.c,c.v].every(Number.isFinite) || c.t <= lastTime || c.t < 0 ||
        c.o <= 0 || c.l <= 0 || c.h < Math.max(c.o,c.c,c.l) || c.l > Math.min(c.o,c.c,c.h) || c.v < 0) {
      return empty("Invalid OHLCV candle data; liquidity analysis blocked");
    }
    lastTime = c.t;
  }
  if (candles.length < leftBars + rightBars + 3) return empty("Not enough candles to confirm equal highs/lows");
  type Pivot = { index: number; price: number; at: number };
  const highs: Pivot[] = [], lows: Pivot[] = [];
  for (let i = leftBars; i < candles.length - rightBars; i++) {
    let isHigh = true, isLow = true;
    for (let j = i-leftBars; j <= i+rightBars; j++) {
      if (j === i) continue;
      if (candles[j]!.h >= candles[i]!.h) isHigh = false;
      if (candles[j]!.l <= candles[i]!.l) isLow = false;
    }
    if (isHigh && i + rightBars < candles.length) highs.push({ index:i, price:candles[i]!.h, at:candles[i]!.t });
    if (isLow && i + rightBars < candles.length) lows.push({ index:i, price:candles[i]!.l, at:candles[i]!.t });
  }
  const cluster = (pivots: Pivot[], side: LiquidityPool["side"]): LiquidityPool[] => {
    const groups: Pivot[][] = [];
    for (const pivot of pivots) {
      const group = groups.find((g) => Math.abs(pivot.price - g.reduce((s,p)=>s+p.price,0)/g.length) /
        (g.reduce((s,p)=>s+p.price,0)/g.length) <= tolerancePct);
      if (group) group.push(pivot); else groups.push([pivot]);
    }
    return groups.filter((g)=>g.length>=2).map((g)=>{
      const level = g.reduce((s,p)=>s+p.price,0)/g.length;
      const lastIndex = Math.max(...g.map((p)=>p.index));
      const confirmedAt = lastIndex + rightBars;
      const swept = candles.slice(confirmedAt + 1).some((c)=> side === "buy-side" ? c.h > level : c.l < level);
      return { side, level, touches:g.length, firstSeenAt:g[0]!.at, lastSeenAt:g[g.length-1]!.at, swept };
    }).sort((a,b)=>b.touches-a.touches || b.lastSeenAt-a.lastSeenAt).slice(0,5);
  };
  return {
    buySide: cluster(highs,"buy-side"),
    sellSide: cluster(lows,"sell-side"),
    tolerancePct,
    explanation:"Equal highs/lows are heuristic clusters of confirmed swing pivots. A wick beyond the averaged cluster level marks it swept; this is not exchange order-book liquidity.",
  };
}
