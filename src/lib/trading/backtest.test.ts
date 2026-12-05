import { beforeEach, describe, expect, it, vi } from "vitest";

import { evaluate } from "./strategy";
import { runBacktest } from "./backtest";
import { DEFAULT_STRATEGY, type Candle, type Signal } from "./types";

vi.mock("./strategy", () => ({ evaluate: vi.fn() }));

const mockedEvaluate = vi.mocked(evaluate);

const candles: Candle[] = Array.from({ length: 110 }, (_, i) => ({
  t: i * 60_000,
  o: 100,
  h: 106,
  l: 99,
  c: i === 109 ? 105 : 100,
  v: 1_000,
}));

const longSignal: Signal = {
  side: "long",
  score: 90,
  reasons: ["test signal"],
  price: 100,
  stop: 95,
  takeProfit: 110,
  htfTrend: "up",
};

const noSignal: Signal = {
  side: "none",
  score: 0,
  reasons: [],
  price: 100,
  stop: null,
  takeProfit: null,
  htfTrend: "flat",
};

beforeEach(() => {
  mockedEvaluate.mockReset();
});

describe("backtest position settlement", () => {
  it("closes an open position on the final candle and includes exit costs", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);

    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000,
      positionPct: 10,
      leverage: 1,
      feePct: 0.04,
      slippagePct: 0.1,
    });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]?.reason).toBe("End of test (forced close)");
    expect(result.trades[0]?.closedAt).toBe(candles[109]?.t);
    expect(result.finalEquity).toBeCloseTo(10_000 + (result.trades[0]?.pnl ?? 0), 8);
    expect(result.equity.at(-1)?.equity).toBe(result.finalEquity);
  });

  it("does not fabricate a trade when no position was opened", () => {
    mockedEvaluate.mockReturnValue(noSignal);

    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000,
      positionPct: 10,
      leverage: 1,
      feePct: 0.04,
      slippagePct: 0.1,
    });

    expect(result.trades).toHaveLength(0);
    expect(result.finalEquity).toBe(10_000);
  });
});
