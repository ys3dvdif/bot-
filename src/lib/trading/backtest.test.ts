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


describe("backtest validation and risk-based sizing", () => {
  const config = {
    initialCapital: 10_000,
    positionPct: 10,
    leverage: 2,
    feePct: 0.04,
    slippagePct: 0.1,
    riskPct: 1,
  };

  it("rejects invalid configuration instead of producing misleading metrics", () => {
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, { ...config, initialCapital: Number.NaN })).toThrow(
      "Backtest configuration must contain finite numbers",
    );
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, { ...config, leverage: 0 })).toThrow(
      "Leverage must be between 1x and 100x",
    );
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, { ...config, feePct: -0.1 })).toThrow(
      "Fee percentage must be between 0 and 100",
    );
  });

  it("rejects malformed candles and non-increasing timestamps", () => {
    const invalid = candles.map((c) => ({ ...c }));
    invalid[5]!.h = Number.NaN;
    expect(() => runBacktest(invalid, DEFAULT_STRATEGY, config)).toThrow(
      "Candles must contain finite OHLCV values",
    );

    const duplicateTime = candles.map((c) => ({ ...c }));
    duplicateTime[5]!.t = duplicateTime[4]!.t;
    expect(() => runBacktest(duplicateTime, DEFAULT_STRATEGY, config)).toThrow(
      "Candle timestamps must be strictly increasing",
    );
  });

  it("sizes a backtest trade from its stop distance and account risk budget", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const result = runBacktest(candles, DEFAULT_STRATEGY, config);

    expect(result.trades).toHaveLength(1);
    const trade = result.trades[0]!;
    const entryRisk = Math.abs(trade.entry - 95) * trade.qty;
    expect(entryRisk).toBeLessThanOrEqual(100);
    expect(trade.qty).toBeGreaterThan(0);
  });


  it("charges signed funding at UTC eight-hour settlement boundaries", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const hourlyCandles = Array.from({ length: 130 }, (_, i) => ({
      t: i * 60 * 60 * 1000, o: 100, h: 106, l: 99, c: 100, v: 1_000,
    }));
    const result = runBacktest(hourlyCandles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0, slippagePct: 0, fundingRatePct: 0.01,
    });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]?.fundingPaid).toBeGreaterThan(0);
    expect(result.fundingPaid).toBeCloseTo(result.trades[0]?.fundingPaid ?? 0);
    expect(result.finalEquity).toBeLessThan(10_000);
  });

  it("prioritizes a simplified liquidation threshold over a stop touched in the same candle", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const liquidationCandles = candles.map((c) => ({ ...c }));
    liquidationCandles[107]!.l = 89;
    const result = runBacktest(liquidationCandles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 100, leverage: 10,
      feePct: 0.04, slippagePct: 0, maintenanceMarginPct: 0.5,
      liquidationFeePct: 0.5,
    });
    expect(result.liquidationCount).toBe(1);
    expect(result.trades[0]?.reason).toContain("Liquidation");
    expect(result.trades[0]?.fees).toBeGreaterThan(0);
  });

  it("uses actual historical funding rates and settlement mark prices", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const eventTime = candles[107]!.t;
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0, slippagePct: 0,
      fundingEvents: [{ fundingTime: eventTime, fundingRate: 0.001, markPrice: 200 }],
    });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]!.fundingPaid).toBeGreaterThan(0);
    expect(result.fundingPaid).toBeCloseTo(result.trades[0]!.fundingPaid);
  });

  it("uses aligned mark-price lows/highs for liquidation rather than last-trade OHLC", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const markPriceCandles = candles.map((c) => ({ ...c }));
    markPriceCandles[107]!.l = 89;
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 100, leverage: 10,
      feePct: 0.04, slippagePct: 0, maintenanceMarginPct: 0.5,
      liquidationFeePct: 0.5, markPriceCandles,
    });
    expect(result.liquidationCount).toBe(1);
    expect(result.trades[0]!.reason).toContain("Liquidation");
  });

  it("rejects mark-price series that are not exactly timestamp-aligned", () => {
    const markPriceCandles = candles.map((c) => ({ ...c }));
    markPriceCandles[5]!.t += 1;
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0, slippagePct: 0, markPriceCandles,
    })).toThrow("align one-to-one");
  });

  it("rejects unsorted or invalid historical funding events", () => {
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0, slippagePct: 0,
      fundingEvents: [
        { fundingTime: candles[108]!.t, fundingRate: 0.001, markPrice: 100 },
        { fundingTime: candles[107]!.t, fundingRate: 0.001, markPrice: 100 },
      ],
    })).toThrow("strictly ordered");
  });

  it("rejects impossible maintenance margin assumptions for selected leverage", () => {
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 10,
      feePct: 0.04, slippagePct: 0, maintenanceMarginPct: 10,
    })).toThrow("Maintenance margin");
  });

  it("uses the default 1% risk budget when riskPct is omitted", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const { riskPct: _riskPct, ...withoutRiskPct } = config;
    const result = runBacktest(candles, DEFAULT_STRATEGY, withoutRiskPct);

    expect(result.trades).toHaveLength(1);
    expect(Math.abs(result.trades[0]!.entry - 95) * result.trades[0]!.qty).toBeLessThanOrEqual(100);
  });
});


describe("backtest performance accounting", () => {
  it("reports gross and net P&L, fees, expectancy and holding duration consistently", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0.04, slippagePct: 0.1,
    });
    const trade = result.trades[0]!;
    expect(result.performance.netPnl).toBeCloseTo(trade.pnl, 8);
    expect(result.performance.feesPaid).toBeCloseTo(trade.fees, 8);
    expect(result.performance.grossPnl).toBeCloseTo(trade.pnl + trade.fees + (trade.fundingPaid ?? 0), 8);
    expect(result.performance.expectancy).toBeCloseTo(trade.pnl, 8);
    expect(result.performance.bestTrade).toBe(trade.pnl);
    expect(result.performance.worstTrade).toBe(trade.pnl);
    expect(result.performance.averageHoldingMs).toBe(trade.closedAt - trade.openedAt);
  });

  it("returns zeroed performance metrics when there are no trades", () => {
    mockedEvaluate.mockReturnValue(noSignal);
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 1,
      feePct: 0, slippagePct: 0,
    });
    expect(result.performance).toEqual({
      grossPnl: 0, netPnl: 0, feesPaid: 0, averageWin: 0,
      averageLoss: 0, expectancy: 0, bestTrade: 0, worstTrade: 0,
      averageHoldingMs: 0,
    });
  });
});


describe("backtest tiered maintenance margin", () => {
  it("uses supplied account tiers for liquidation and reports the model", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const markPriceCandles = candles.map((c) => ({ ...c }));
    markPriceCandles[107]!.l = 40;
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 2,
      feePct: 0, slippagePct: 0, markPriceCandles,
      maintenanceMarginTiers: [
        { notionalFloor: 0, notionalCap: 100_000, maintenanceMarginRate: 0.005, maintenanceAmount: 0, initialLeverage: 20 },
      ],
    });
    expect(result.marginModel).toBe("account-brackets-current");
    expect(result.liquidationCount).toBe(1);
  });

  it("fails closed on malformed margin tiers", () => {
    expect(() => runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 2,
      feePct: 0, slippagePct: 0,
      maintenanceMarginTiers: [
        { notionalFloor: 10, notionalCap: 100_000, maintenanceMarginRate: 0.005, maintenanceAmount: 0, initialLeverage: 20 },
      ],
    })).toThrow("start at zero notional");
  });
});


describe("tiered margin leverage caps", () => {
  it("does not charge entry fees when the account bracket rejects the requested leverage", () => {
    mockedEvaluate.mockReturnValueOnce(longSignal).mockReturnValue(noSignal);
    const result = runBacktest(candles, DEFAULT_STRATEGY, {
      initialCapital: 10_000, positionPct: 10, leverage: 2,
      feePct: 0.1, slippagePct: 0,
      maintenanceMarginTiers: [
        { notionalFloor: 0, notionalCap: 100_000, maintenanceMarginRate: 0.005, maintenanceAmount: 0, initialLeverage: 1 },
      ],
    });
    expect(result.trades).toHaveLength(0);
    expect(result.finalEquity).toBe(10_000);
  });
});
