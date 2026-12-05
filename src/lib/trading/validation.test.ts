import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate } from "./strategy";
import { DEFAULT_STRATEGY, type Candle, type Signal } from "./types";
import { runOutOfSampleBacktest, runWalkForwardBacktest } from "./validation";

vi.mock("./strategy", () => ({ evaluate: vi.fn() }));
const mockedEvaluate = vi.mocked(evaluate);
const candles: Candle[] = Array.from({ length: 500 }, (_, i) => ({
  t: i * 60_000, o: 100, h: 106, l: 99, c: 100 + (i % 3), v: 1_000,
}));
const signal: Signal = {
  side: "long", score: 90, reasons: ["test"], price: 100,
  stop: 95, takeProfit: 110, htfTrend: "up",
};
const config = {
  initialCapital: 10_000, positionPct: 10, leverage: 1,
  feePct: 0.04, slippagePct: 0.1,
};

beforeEach(() => mockedEvaluate.mockReset());

describe("out-of-sample validation", () => {
  it("blocks all entries before the chronological holdout boundary", () => {
    mockedEvaluate.mockReturnValue(signal);
    const result = runOutOfSampleBacktest(candles, DEFAULT_STRATEGY, config);
    expect(result.trainingCandles + result.testCandles).toBe(candles.length);
    expect(result.result.trades.length).toBeGreaterThan(0);
    expect(result.result.trades.every((trade) => trade.openedAt >= result.splitAt)).toBe(true);
    expect(result.result.equity.every((point) => point.t >= result.splitAt)).toBe(true);
  });

  it("rejects invalid split ratios and insufficient history", () => {
    expect(() => runOutOfSampleBacktest(candles, DEFAULT_STRATEGY, config, 1)).toThrow("Training ratio");
    expect(() => runOutOfSampleBacktest(candles.slice(0, 20), DEFAULT_STRATEGY, config)).toThrow("Insufficient candles");
  });
});

describe("walk-forward validation", () => {
  it("evaluates successive unseen test windows with fixed parameters", () => {
    mockedEvaluate.mockReturnValue(signal);
    const result = runWalkForwardBacktest(candles, DEFAULT_STRATEGY, config, 250, 50);
    expect(result.folds.length).toBeGreaterThan(1);
    expect(result.folds.every((fold) => fold.result.trades.every((trade) => trade.openedAt >= fold.testStart))).toBe(true);
    expect(result.totalTrades).toBe(result.folds.reduce((sum, fold) => sum + fold.result.trades.length, 0));
  });

  it("rejects training windows shorter than indicator warmup", () => {
    expect(() => runWalkForwardBacktest(candles, DEFAULT_STRATEGY, config, 10, 20)).toThrow("warmup");
  });
});
