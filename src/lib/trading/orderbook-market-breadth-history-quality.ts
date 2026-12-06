import {
  isTheTrueTradeBreadthObservation,
  type TheTrueTradeBreadthObservation,
} from "./orderbook-market-breadth-history";

export type TheTrueTradeBreadthHistoryQuality = {
  scans: number;
  collectionDurationMs: number | null;
  medianScanIntervalMs: number | null;
  maximumScanGapMs: number | null;
  longGapCount: number;
  connectedTransitions: number;
  connectedTransitionPct: number | null;
  freshMarketCoveragePct: number | null;
  buyPressureStdDevPct: number | null;
  sellPressureStdDevPct: number | null;
  balancedStdDevPct: number | null;
  medianSpreadStdDevBps: number | null;
  medianAbsImbalanceStdDevPct: number | null;
  medianMicropriceEdgeStdDevBps: number | null;
};

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function populationStdDev(values: readonly number[]): number | null {
  // A single scan cannot establish variability; do not label it as zero variation.
  if (values.length < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Describes sampling continuity and cross-scan metric variability.
 * This is a data-quality summary, not a prediction or trading-performance measure.
 */
export function summarizeTheTrueTradeBreadthHistoryQuality(
  history: readonly TheTrueTradeBreadthObservation[],
  maxConnectedGapMs = 90_000,
): TheTrueTradeBreadthHistoryQuality {
  if (!Array.isArray(history) || !Number.isSafeInteger(maxConnectedGapMs) || maxConnectedGapMs <= 0) {
    throw new TypeError("Invalid breadth history or maximum connected gap");
  }

  const byTimestamp = new Map<number, TheTrueTradeBreadthObservation>();
  for (const item of history) {
    if (isTheTrueTradeBreadthObservation(item)) byTimestamp.set(item.timestamp, item);
  }
  const scans = [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp);
  const intervals = scans.slice(1).map((item, index) => item.timestamp - scans[index]!.timestamp);
  const connectedTransitions = intervals.filter((gap) => gap <= maxConnectedGapMs).length;
  const requestedMarkets = scans.reduce((sum, item) => sum + item.requestedMarkets, 0);
  const freshMarkets = scans.reduce((sum, item) => sum + item.freshMarkets, 0);
  const collectMetric = (key: "buyPressurePct" | "sellPressurePct" | "balancedPct" | "medianSpreadBps") =>
    scans.map((item) => item[key]).filter((value): value is number =>
      typeof value === "number" && Number.isFinite(value));

  return {
    scans: scans.length,
    collectionDurationMs: scans.length >= 2 ? scans[scans.length - 1]!.timestamp - scans[0]!.timestamp : null,
    medianScanIntervalMs: median(intervals),
    maximumScanGapMs: intervals.length ? Math.max(...intervals) : null,
    longGapCount: intervals.filter((gap) => gap > maxConnectedGapMs).length,
    connectedTransitions,
    connectedTransitionPct: intervals.length ? connectedTransitions / intervals.length * 100 : null,
    freshMarketCoveragePct: requestedMarkets ? freshMarkets / requestedMarkets * 100 : null,
    buyPressureStdDevPct: populationStdDev(collectMetric("buyPressurePct")),
    sellPressureStdDevPct: populationStdDev(collectMetric("sellPressurePct")),
    balancedStdDevPct: populationStdDev(collectMetric("balancedPct")),
    medianSpreadStdDevBps: populationStdDev(collectMetric("medianSpreadBps")),
    medianAbsImbalanceStdDevPct: populationStdDev(collectMetric("medianAbsImbalancePct")),
    medianMicropriceEdgeStdDevBps: populationStdDev(collectMetric("medianMicropriceEdgeBps")),
  };
}
