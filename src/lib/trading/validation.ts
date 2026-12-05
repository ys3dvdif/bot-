import { runBacktest, type BacktestConfig, type BacktestResult } from "./backtest";
import type { Candle, StrategyParams } from "./types";

export type OutOfSampleResult = {
  splitIndex: number;
  splitAt: number;
  trainingCandles: number;
  testCandles: number;
  result: BacktestResult;
};

export type WalkForwardFold = {
  index: number;
  trainingStart: number;
  testStart: number;
  testEnd: number;
  trainingCandles: number;
  testCandles: number;
  result: BacktestResult;
};

export type WalkForwardResult = {
  folds: WalkForwardFold[];
  averageReturnPct: number;
  averageMaxDrawdownPct: number;
  profitableFolds: number;
  totalTrades: number;
};

function validateWindow(trainBars: number, testBars: number) {
  if (!Number.isSafeInteger(trainBars) || trainBars < 10) throw new RangeError("Training window must be at least 10 candles");
  if (!Number.isSafeInteger(testBars) || testBars < 1) throw new RangeError("Test window must be at least 1 candle");
}

/** Chronological 70/30-style holdout. Indicators see earlier history, but entries are blocked until the test boundary. */
export function runOutOfSampleBacktest(
  candles: Candle[],
  strategy: StrategyParams,
  config: BacktestConfig,
  trainRatio = 0.7,
): OutOfSampleResult {
  if (!Number.isFinite(trainRatio) || trainRatio <= 0 || trainRatio >= 1) {
    throw new RangeError("Training ratio must be greater than 0 and less than 1");
  }
  const splitIndex = Math.floor(candles.length * trainRatio);
  const warmup = Math.max(strategy.emaSlow * strategy.htfMultiplier, strategy.srLookback, strategy.macdSlow + strategy.macdSignal) + 2;
  if (splitIndex < warmup || candles.length - splitIndex < 2) {
    throw new RangeError("Insufficient candles for a chronological out-of-sample test");
  }
  const splitAt = candles[splitIndex]!.t;
  const result = runBacktest(candles, strategy, { ...config, tradeStartAt: splitAt });
  return {
    splitIndex,
    splitAt,
    trainingCandles: splitIndex,
    testCandles: candles.length - splitIndex,
    result: {
      ...result,
      equity: result.equity.filter((point) => point.t >= splitAt),
      trades: result.trades.filter((trade) => trade.openedAt >= splitAt),
    },
  };
}

/** Fixed-parameter rolling walk-forward. No parameter fitting is performed on any fold. */
export function runWalkForwardBacktest(
  candles: Candle[],
  strategy: StrategyParams,
  config: BacktestConfig,
  trainBars: number,
  testBars: number,
): WalkForwardResult {
  validateWindow(trainBars, testBars);
  const warmup = Math.max(strategy.emaSlow * strategy.htfMultiplier, strategy.srLookback, strategy.macdSlow + strategy.macdSignal) + 2;
  if (trainBars < warmup) throw new RangeError("Training window is shorter than the strategy indicator warmup");
  const folds: WalkForwardFold[] = [];
  let foldIndex = 0;
  for (let start = 0; start + trainBars + testBars <= candles.length; start += testBars) {
    const testStartIndex = start + trainBars;
    const end = testStartIndex + testBars;
    const window = candles.slice(start, end);
    const splitAt = candles[testStartIndex]!.t;
    const result = runBacktest(window, strategy, {
      ...config,
      markPriceCandles: config.markPriceCandles?.slice(start, end),
      tradeStartAt: splitAt,
    });
    const testEnd = candles[end - 1]!.t;
    folds.push({
      index: ++foldIndex,
      trainingStart: candles[start]!.t,
      testStart: splitAt,
      testEnd,
      trainingCandles: trainBars,
      testCandles: testBars,
      result: {
        ...result,
        equity: result.equity.filter((point) => point.t >= splitAt),
        trades: result.trades.filter((trade) => trade.openedAt >= splitAt),
      },
    });
  }
  if (folds.length === 0) throw new RangeError("Insufficient candles for one complete walk-forward fold");
  const averageReturnPct = folds.reduce((sum, fold) => sum + fold.result.totalReturnPct, 0) / folds.length;
  const averageMaxDrawdownPct = folds.reduce((sum, fold) => sum + fold.result.maxDrawdownPct, 0) / folds.length;
  return {
    folds,
    averageReturnPct,
    averageMaxDrawdownPct,
    profitableFolds: folds.filter((fold) => fold.result.totalReturnPct > 0).length,
    totalTrades: folds.reduce((sum, fold) => sum + fold.result.trades.length, 0),
  };
}
