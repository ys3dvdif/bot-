import type { Candle } from "./types";

export type HistoricalDataQuality = {
  candleCount: number;
  inferredIntervalMs: number;
  intervalConsistencyPct: number;
  gapCount: number;
  largestGapIntervals: number;
  flatCandleCount: number;
  zeroVolumeCount: number;
  extremeReturnCount: number;
  warnings: string[];
  usable: boolean;
};

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Diagnostics only: never edits, fills, resamples, or silently drops candles.
 * The inferred interval is the median positive timestamp delta.
 */
export function analyzeHistoricalDataQuality(candles: Candle[]): HistoricalDataQuality {
  if (!Array.isArray(candles) || candles.length < 100) {
    throw new RangeError("At least 100 candles are required for data-quality analysis");
  }
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]!;
    if (![candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite) ||
        candle.t < 0 || candle.o <= 0 || candle.h <= 0 || candle.l <= 0 || candle.c <= 0 || candle.v < 0 ||
        candle.h < Math.max(candle.o, candle.c, candle.l) ||
        candle.l > Math.min(candle.o, candle.c, candle.h) ||
        (i > 0 && candle.t <= candles[i - 1]!.t)) {
      throw new RangeError(`Invalid or unordered candle at index ${i}`);
    }
  }

  const deltas = candles.slice(1).map((candle, index) => candle.t - candles[index]!.t);
  const inferredIntervalMs = median(deltas);
  if (!(inferredIntervalMs > 0) || !Number.isFinite(inferredIntervalMs)) {
    throw new RangeError("Could not infer a valid candle interval");
  }
  const intervalConsistencyPct = deltas.filter((delta) =>
    Math.abs(delta - inferredIntervalMs) <= Math.max(1, inferredIntervalMs * 0.01)
  ).length / deltas.length * 100;
  const gapMultiples = deltas.map((delta) => delta / inferredIntervalMs);
  const gapCount = gapMultiples.filter((multiple) => multiple > 1.5).length;
  const largestGapIntervals = gapMultiples.reduce((largest, value) => Math.max(largest, value), 0);
  const flatCandleCount = candles.filter((candle) =>
    candle.o === candle.h && candle.h === candle.l && candle.l === candle.c
  ).length;
  const zeroVolumeCount = candles.filter((candle) => candle.v === 0).length;

  const returns = candles.slice(1).map((candle, index) =>
    Math.abs(Math.log(candle.c / candles[index]!.c))
  );
  const returnMedian = median(returns);
  const deviations = returns.map((value) => Math.abs(value - returnMedian));
  const mad = median(deviations);
  const robustScale = 1.4826 * mad;
  const extremeThreshold = Math.max(returnMedian * 8, returnMedian + robustScale * 8, 0.03);
  const extremeReturnCount = returns.filter((value) => value > extremeThreshold).length;

  const warnings: string[] = [];
  if (intervalConsistencyPct < 95) warnings.push("Irregular candle intervals: less than 95% match the inferred interval.");
  if (gapCount > 0) warnings.push(`${gapCount} timestamp gaps exceed 1.5 inferred intervals; missing candles are not filled.`);
  if (flatCandleCount / candles.length > 0.1) warnings.push("More than 10% of candles have identical OHLC prices.");
  if (zeroVolumeCount / candles.length > 0.1) warnings.push("More than 10% of candles have zero volume.");
  if (extremeReturnCount > 0) warnings.push(`${extremeReturnCount} unusually large close-to-close returns need source verification.`);
  const usable = intervalConsistencyPct >= 80 && gapCount / deltas.length <= 0.05 &&
    flatCandleCount / candles.length <= 0.5 && extremeReturnCount / returns.length <= 0.02;

  if (!usable) warnings.push("Data quality gate: dataset is not suitable for strategy evaluation until reviewed.");
  return {
    candleCount: candles.length,
    inferredIntervalMs,
    intervalConsistencyPct,
    gapCount,
    largestGapIntervals,
    flatCandleCount,
    zeroVolumeCount,
    extremeReturnCount,
    warnings,
    usable,
  };
}
