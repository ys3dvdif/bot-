import type { OrderBookObservation } from "./orderbook-research";

export type OrderBookPressureStability = {
  snapshots: number;
  collectionDurationMs: number;
  medianGapMs: number | null;
  maxGapMs: number | null;
  pressureFlipCount: number;
  pressureFlipRatePct: number | null;
  averageRunLength: number | null;
  longestRun: number;
  pressureCounts: {
    buy_pressure: number;
    sell_pressure: number;
    balanced: number;
  };
};

/**
 * Describes how often the observed TheTrueTrade order-book pressure label changes.
 * This is a retrospective summary, not a forecast or trading signal.
 */
export function analyzeOrderBookPressureStability(
  history: readonly OrderBookObservation[],
  tickerId: string,
  windowSize = 100,
  maxGapPerStepMs = 30_000,
): OrderBookPressureStability {
  if (!Array.isArray(history) ||
      !/^[A-Z0-9]+-PERP$/.test(tickerId) ||
      !Number.isSafeInteger(windowSize) || windowSize < 2 || windowSize > 500 ||
      !Number.isFinite(maxGapPerStepMs) || maxGapPerStepMs <= 0) {
    throw new TypeError("Invalid order-book pressure stability input");
  }

  const seenTimestamps = new Set<number>();
  const observations = history
    .filter((item) => item.tickerId === tickerId)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((item) => {
      if (
        !Number.isSafeInteger(item.timestamp) || item.timestamp < 0 ||
        !Number.isFinite(item.midPrice) || item.midPrice <= 0 ||
        !["buy_pressure", "sell_pressure", "balanced"].includes(item.pressure) ||
        seenTimestamps.has(item.timestamp)
      ) return false;
      seenTimestamps.add(item.timestamp);
      return true;
    })
    .slice(-windowSize);

  const pressureCounts = {
    buy_pressure: 0,
    sell_pressure: 0,
    balanced: 0,
  };
  for (const item of observations) pressureCounts[item.pressure] += 1;

  const gaps: number[] = [];
  let pressureFlipCount = 0;
  let currentRunLength = observations.length ? 1 : 0;
  let longestRun = currentRunLength;
  let runCount = observations.length ? 1 : 0;

  for (let index = 1; index < observations.length; index += 1) {
    const previous = observations[index - 1]!;
    const current = observations[index]!;
    const gap = current.timestamp - previous.timestamp;
    gaps.push(gap);
    if (gap > maxGapPerStepMs) {
      currentRunLength = 1;
      runCount += 1;
      longestRun = Math.max(longestRun, currentRunLength);
      continue;
    }
    if (current.pressure !== previous.pressure) {
      pressureFlipCount += 1;
      currentRunLength = 1;
      runCount += 1;
    } else {
      currentRunLength += 1;
    }
    longestRun = Math.max(longestRun, currentRunLength);
  }

  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const medianGapMs = sortedGaps.length === 0 ? null : sortedGaps.length % 2
    ? sortedGaps[(sortedGaps.length - 1) / 2]!
    : (sortedGaps[sortedGaps.length / 2 - 1]! + sortedGaps[sortedGaps.length / 2]!) / 2;
  const validTransitions = Math.max(0, observations.length - 1 -
    gaps.filter((gap) => gap > maxGapPerStepMs).length);

  return {
    snapshots: observations.length,
    collectionDurationMs: observations.length > 1
      ? observations[observations.length - 1]!.timestamp - observations[0]!.timestamp
      : 0,
    medianGapMs,
    maxGapMs: gaps.length ? Math.max(...gaps) : null,
    pressureFlipCount,
    pressureFlipRatePct: validTransitions > 0 ? pressureFlipCount / validTransitions * 100 : null,
    averageRunLength: runCount > 0 ? observations.length / runCount : null,
    longestRun,
    pressureCounts,
  };
}
