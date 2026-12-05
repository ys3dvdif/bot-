import { describe, expect, it, vi } from "vitest";
import { evaluateStrategyCandidate } from "./walk-forward";
import { DEFAULT_STRATEGY, type StrategyParams } from "./types";
import * as backtest from "./backtest";

vi.mock("./backtest", () => ({ runBacktest: vi.fn() }));
const mockedRun = vi.mocked(backtest.runBacktest);
const candles = Array.from({ length: 200 }, (_, i) => ({ t: i * 60_000, o: 100, h: 105, l: 95, c: 100 + i * 0.01, v: 1000 }));
const config = { initialCapital: 10_000, positionPct: 10, leverage: 1, feePct: 0.04, slippagePct: 0.1 };
const result = (ret: number, dd: number, expectancy: number, count = 4) => ({
  totalReturnPct: ret, maxDrawdownPct: dd, finalEquity: 10_000 * (1 + ret / 100), performance: { expectancy, netPnl: expectancy * count, grossPnl: expectancy * count + 1, feesPaid: 1 }, trades: Array.from({ length: count }, (_, i) => ({ id: String(i), qty: 1, entry: 100, exit: 101, pnl: 1, fees: 0.1, openedAt: i, closedAt: i + 1 })),
}) as unknown as ReturnType<typeof backtest.runBacktest>;

describe("walk-forward candidate promotion", () => {
  it("promotes only when candidate beats baseline return and expectancy with sufficient trades", () => {
    mockedRun.mockImplementation((_candles, params) => params.minScore === 60 ? result(1, 3, 2) : result(2, 4, 3));
    const candidate: StrategyParams = { ...DEFAULT_STRATEGY, minScore: 65 };
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-a", params: candidate }, config, { minimumDistinctRegimes: 1 });
    expect(decision.promoted).toBe(true);
    expect(decision.folds).toHaveLength(3);
    expect(decision.positiveReturnFolds).toBe(3);
    expect(decision.worstFoldReturnImprovementPct).toBe(1);
  });

  it("refuses promotion when any fold has too few trades", () => {
    mockedRun.mockImplementation((_candles, params) => params.minScore === 60 ? result(1, 3, 2) : result(2, 4, 3, 1));
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-b", params: { ...DEFAULT_STRATEGY, minScore: 65 } }, config, { minimumDistinctRegimes: 1 });
    expect(decision.promoted).toBe(false);
    expect(decision.reason).toContain("insufficient");
  });

  it("rejects candidates exceeding the drawdown ceiling", () => {
    mockedRun.mockImplementation((_candles, params) => params.minScore === 60 ? result(1, 3, 2) : result(2, 18, 3));
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-c", params: { ...DEFAULT_STRATEGY, minScore: 65 } }, config, { minimumDistinctRegimes: 1 });
    expect(decision.promoted).toBe(false);
    expect(decision.reason).toContain("drawdown");
  });

  it("rejects a candidate whose median is positive but too few folds beat baseline", () => {
    let call = 0;
    mockedRun.mockImplementation((_candles, params) => {
      if (params.minScore === 60) return result(1, 3, 2);
      call++;
      return call % 2 === 1 ? result(2, 4, 3) : result(0.5, 4, 3);
    });
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-inconsistent", params: { ...DEFAULT_STRATEGY, minScore: 65 } }, config, { minimumPositiveReturnFolds: 3, minimumDistinctRegimes: 1 });
    expect(decision.promoted).toBe(false);
    expect(decision.positiveReturnFolds).toBe(2);
    expect(decision.reason).toContain("consistency");
  });

  it("rejects severe underperformance in the weakest fold", () => {
    let call = 0;
    mockedRun.mockImplementation((_candles, params) => {
      if (params.minScore === 60) return result(1, 3, 2);
      call++;
      return call === 1 ? result(2, 4, 3) : call === 2 ? result(0, 4, 3) : result(-8, 4, 3);
    });
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-weak-fold", params: { ...DEFAULT_STRATEGY, minScore: 65 } }, config, { minimumPositiveReturnFolds: 1, minimumDistinctRegimes: 1 });
    expect(decision.promoted).toBe(false);
    expect(decision.worstFoldReturnImprovementPct).toBe(-9);
    expect(decision.reason).toContain("weakest fold");
  });

  it("blocks promotion when the historical sample lacks distinct market regimes", () => {
    mockedRun.mockImplementation((_candles, params) => params.minScore === 60 ? result(1, 3, 2) : result(2, 4, 3));
    const decision = evaluateStrategyCandidate(candles, DEFAULT_STRATEGY, { id: "candidate-one-regime", params: { ...DEFAULT_STRATEGY, minScore: 65 } }, config, { minimumDistinctRegimes: 2 });
    expect(decision.regimesCovered).toBe(1);
    expect(decision.promoted).toBe(false);
    expect(decision.reason).toContain("distinct market regimes");
    expect(decision.folds.every((fold) => fold.regime === "trend_up")).toBe(true);
  });

  it("rejects non-finite backtest metrics instead of marking a candidate eligible", () => {
    mockedRun.mockImplementation((_candles, params) =>
      params.minScore === 60 ? result(1, 3, 2) : result(Number.NaN, 4, 3),
    );
    expect(() => evaluateStrategyCandidate(
      candles,
      DEFAULT_STRATEGY,
      { id: "candidate-invalid-metrics", params: { ...DEFAULT_STRATEGY, minScore: 65 } },
      config,
    )).toThrow(/Non-finite or invalid backtest metrics/);
  });

  it("validates chronological candles and fold configuration", () => {
    expect(() => evaluateStrategyCandidate(candles.slice(0, 50), DEFAULT_STRATEGY, { id: "x", params: DEFAULT_STRATEGY }, config)).toThrow("100 ordered candles");
    const broken = candles.map(c => ({ ...c }));
    broken[20]!.t = broken[19]!.t;
    expect(() => evaluateStrategyCandidate(broken, DEFAULT_STRATEGY, { id: "x", params: DEFAULT_STRATEGY }, config)).toThrow("strictly chronological");
  });
});
