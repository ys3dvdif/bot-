import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { credentialStatus } from "./exchange.server";
import { runBacktest } from "./trading/backtest";
import { runOutOfSampleBacktest, runWalkForwardBacktest } from "./trading/validation";
import { DEFAULT_STRATEGY, TIMEFRAME_MS, type Timeframe } from "./trading/types";
import { evaluate } from "./trading/strategy";
import { analyzeMarketStructure } from "./trading/market-structure";
import { analyzePriceAction } from "./trading/price-action";
import { analyzeLiquidityPools } from "./trading/liquidity-pools";
import { analyzeFibonacci } from "./trading/fibonacci";
import { analyzeIchimoku } from "./trading/ichimoku";
import { evaluateConfluence } from "./trading/confluence";
import { assessCandleFreshness } from "./trading/freshness";
import { fetchTheTrueTradeContracts, fetchTheTrueTradeOrderBook } from "./trading/thetruetrade";
import { fetchBinanceUsdMFuturesCandles } from "./trading/binance-futures";
import { fetchBinanceFundingHistory, fetchBinanceMarkPriceCandles, fetchBinanceLeverageBrackets } from "./trading/binance-derivatives";
import { fetchPreferredQuote } from "./trading/quote-source";

export const getCredentialStatus = createServerFn({ method: "GET" }).handler(async () => credentialStatus());

const strategySchema = z.object({
  emaFast: z.number().int().min(2).max(200),
  emaSlow: z.number().int().min(3).max(400),
  rsiPeriod: z.number().int().min(2).max(100),
  rsiOverbought: z.number().min(50).max(100),
  rsiOversold: z.number().min(0).max(50),
  macdFast: z.number().int().min(2).max(100),
  macdSlow: z.number().int().min(3).max(200),
  macdSignal: z.number().int().min(2).max(100),
  bbPeriod: z.number().int().min(5).max(200),
  bbStdDev: z.number().min(0.5).max(5),
  atrPeriod: z.number().int().min(2).max(100),
  volumePeriod: z.number().int().min(2).max(200),
  volumeMultiplier: z.number().min(0.5).max(5),
  srLookback: z.number().int().min(10).max(500),
  htfMultiplier: z.number().int().min(1).max(12),
  requireHtfConfirmation: z.boolean(),
  minScore: z.number().min(0).max(100),
  atrStopMult: z.number().min(0.2).max(10),
  atrTakeProfitMult: z.number().min(0.2).max(20),
});

export const runBacktestFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z
      .object({
        symbol: z.string().min(3).max(20),
        timeframe: z.enum(["5m", "15m", "1h", "4h", "1d"]),
        from: z.number(),
        to: z.number(),
        strategy: strategySchema,
        initialCapital: z.number().min(100).max(10_000_000),
        positionPct: z.number().min(1).max(100),
        leverage: z.number().min(1).max(20),
        feePct: z.number().min(0).max(1),
        slippagePct: z.number().min(0).max(2),
        maintenanceMarginPct: z.number().min(0).max(19).optional(),
        liquidationFeePct: z.number().min(0).max(20).optional(),
      })
      .refine((v) => v.to > v.from, "End date must be after start date")
      .parse(d),
  )
  .handler(async ({ data }) => {
    const tf = data.timeframe as Timeframe;
    const bracketKey = process.env["BINANCE_API_KEY"];
    const bracketSecret = process.env["BINANCE_API_SECRET"];
    if (Boolean(bracketKey) !== Boolean(bracketSecret)) {
      throw new Error("Binance margin-data credentials are incomplete; configure both server-side secrets or neither.");
    }
    const [candles, markPriceCandles, fundingEvents, bracketSnapshot] = await Promise.all([
      fetchBinanceUsdMFuturesCandles(data.symbol, tf, data.from, data.to),
      fetchBinanceMarkPriceCandles(data.symbol, tf, data.from, data.to),
      fetchBinanceFundingHistory(data.symbol, data.from, data.to),
      bracketKey && bracketSecret
        ? fetchBinanceLeverageBrackets(data.symbol, bracketKey, bracketSecret)
        : Promise.resolve(null),
    ]);
    if (candles.length !== markPriceCandles.length || candles.some((candle, index) => candle.t !== markPriceCandles[index]?.t)) {
      throw new Error("Historical mark-price candles do not align with trade candles; backtest stopped safely.");
    }
    const strategy = { ...DEFAULT_STRATEGY, ...data.strategy };
    const simulationConfig = {
      ...data, markPriceCandles, fundingEvents,
      ...(bracketSnapshot ? { maintenanceMarginTiers: bracketSnapshot.brackets } : {}),
    };
    const r = runBacktest(candles, strategy, simulationConfig);
    const outOfSample = runOutOfSampleBacktest(candles, strategy, simulationConfig, 0.7);
    const trainBars = Math.floor(candles.length * 0.5);
    const testBars = Math.floor(candles.length * 0.2);
    const walkForward = runWalkForwardBacktest(candles, strategy, simulationConfig, trainBars, testBars);
    const stride = Math.max(1, Math.floor(r.equity.length / 400));
    return {
      ...r,
      profitFactor: Number.isFinite(r.profitFactor) ? r.profitFactor : null,
      equity: r.equity.filter((_, i) => i % stride === 0),
      trades: r.trades.map((t) => ({ ...t, symbol: data.symbol })),
      outOfSample: {
        ...outOfSample,
        result: {
          ...outOfSample.result,
          profitFactor: Number.isFinite(outOfSample.result.profitFactor) ? outOfSample.result.profitFactor : null,
          trades: outOfSample.result.trades.map((t) => ({ ...t, symbol: data.symbol })),
        },
      },
      walkForward: {
        ...walkForward,
        folds: walkForward.folds.map((fold) => ({
          ...fold,
          result: {
            ...fold.result,
            profitFactor: Number.isFinite(fold.result.profitFactor) ? fold.result.profitFactor : null,
            trades: fold.result.trades.map((t) => ({ ...t, symbol: data.symbol })),
          },
        })),
      },
      candleCount: candles.length,
      candleSource: "Binance USD-M Futures" as const,
      markPriceCandleCount: markPriceCandles.length,
      fundingEventCount: fundingEvents.length,
      derivativesDataSource: "Binance USD-M historical mark-price klines and funding settlements" as const,
      marginModel: r.marginModel,
      marginBracketSource: bracketSnapshot ? "Binance account-specific current leverage brackets" as const : "Manual flat maintenance-margin assumption" as const,
      marginBracketFetchedAt: bracketSnapshot?.fetchedAt ?? null,
    };
  });

/**
 * Independent multi-timeframe signal from closed Binance USD-M candles.
 * The higher-timeframe feed is fetched separately; incomplete/stale context
 * cannot be silently replaced with locally aggregated candles.
 */
export const getMultiTimeframeSignal = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({
      symbol: z.string().regex(/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/),
      timeframe: z.enum(["5m", "15m", "1h", "4h", "1d"]),
      higherTimeframe: z.enum(["5m", "15m", "1h", "4h", "1d"]),
      from: z.number().int().nonnegative(),
      to: z.number().int().positive(),
      strategy: strategySchema,
    })
      .refine((v) => v.to > v.from, "End time must be after start time")
      .refine(
        (v) => TIMEFRAME_MS[v.higherTimeframe] > TIMEFRAME_MS[v.timeframe] &&
          TIMEFRAME_MS[v.higherTimeframe] % TIMEFRAME_MS[v.timeframe] === 0,
        "Higher timeframe must be a larger aligned interval",
      )
      .parse(d),
  )
  .handler(async ({ data }) => {
    const baseTimeframe = data.timeframe as Timeframe;
    const higherTimeframe = data.higherTimeframe as Timeframe;
    const [primaryRaw, higherRaw] = await Promise.all([
      fetchBinanceUsdMFuturesCandles(data.symbol, baseTimeframe, data.from, data.to),
      fetchBinanceUsdMFuturesCandles(data.symbol, higherTimeframe, data.from, data.to),
    ]);
    const now = Date.now();
    const primaryStep = TIMEFRAME_MS[baseTimeframe];
    const higherStep = TIMEFRAME_MS[higherTimeframe];
    const primary = primaryRaw.filter((candle) => candle.t + primaryStep <= now);
    const latestPrimary = primary.at(-1);
    const higher = latestPrimary
      ? higherRaw.filter((candle) => candle.t + higherStep <= now && candle.t + higherStep <= latestPrimary.t + primaryStep)
      : [];
    const primaryFreshness = assessCandleFreshness(primary, primaryStep, now);
    const higherFreshness = assessCandleFreshness(higher, higherStep, now);
    const baseSignal = evaluate(primary, { ...DEFAULT_STRATEGY, ...data.strategy }, higher);
    const freshnessBlocked = !primaryFreshness.fresh || !higherFreshness.fresh;
    const signal = freshnessBlocked ? {
      ...baseSignal,
      side: "none" as const,
      stop: null,
      takeProfit: null,
      reasons: [...baseSignal.reasons, "NO_TRADE: primary or higher-timeframe market feed is stale or unavailable"],
    } : baseSignal;
    const marketStructure = analyzeMarketStructure(primary);
    const priceAction = analyzePriceAction(primary);
    const liquidityPools = analyzeLiquidityPools(primary);
    const fibonacci = analyzeFibonacci(primary);
    const ichimoku = analyzeIchimoku(primary);
    const confluence = evaluateConfluence({ signal, marketStructure, priceAction, liquidityPools, fibonacci, ichimoku });
    const decisionSignal = {
      ...signal,
      side: confluence.side,
      score: confluence.score,
      reasons: [...signal.reasons, ...confluence.reasons],
      stop: confluence.side === "none" ? null : signal.stop,
      takeProfit: confluence.side === "none" ? null : signal.takeProfit,
    };
    return {
      ok: true as const,
      source: "Binance USD-M Futures",
      fetchedAt: now,
      freshness: { primary: primaryFreshness, higher: higherFreshness },
      symbol: data.symbol,
      timeframe: baseTimeframe,
      higherTimeframe,
      primaryCandleCount: primary.length,
      higherTimeframeCandleCount: higher.length,
      signal: decisionSignal,
      baseSignal,
      marketStructure,
      priceAction,
      liquidityPools,
      fibonacci,
      ichimoku,
      confluence,
      noTrade: decisionSignal.side === "none",
    };
  });

export const analyzeSignal = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z
      .object({
        symbol: z.string().max(20),
        timeframe: z.string().max(5),
        side: z.enum(["long", "short", "none"]),
        score: z.number(),
        price: z.number(),
        reasons: z.array(z.string().max(200)).max(20),
        htfTrend: z.string().max(10),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { streamResponse, GatewayError } = await import("@lovable.dev/ai-gateway");
    const prompt = `You are a cautious trading analyst. Explain this rule-based setup in 4-6 short bullet points: what the indicators say, what would invalidate it, and the main risks. Give an independent quality rating from 0-100 on the first line as "AI score: N". Never promise profits or certainty; remind that deterministic risk rules and user confirmation decide execution.\n\nSetup: ${JSON.stringify(data)}`;
    try {
      const stream = await streamResponse({ model: "openai/gpt-6.1-sol", input: prompt });
      let text = "";
      for await (const ev of stream) {
        if (ev.type === "response.output_text.delta") text += ev.delta;
      }
      const m = /AI score:\s*(\d{1,3})/i.exec(text);
      return { ok: true as const, text, aiScore: m ? Math.min(100, Number(m[1])) : null };
    } catch (e) {
      console.error("AI analysis failed", e instanceof GatewayError ? e.code : e);
      return { ok: false as const, text: "AI analysis is unavailable right now. The deterministic signal and risk rules still apply.", aiScore: null };
    }
  });

/** Public TheTrueTrade market discovery. Read-only; no credentials or trading permissions. */
export const getTheTrueTradeMarkets = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const markets = await fetchTheTrueTradeContracts();
    return { ok: true as const, source: "TheTrueTrade", fetchedAt: Date.now(), markets };
  } catch (error) {
    return {
      ok: false as const,
      source: "TheTrueTrade",
      fetchedAt: Date.now(),
      markets: [],
      error: error instanceof Error ? error.message : "Market data is unavailable",
    };
  }
});

/** Public TheTrueTrade order-book snapshot. Strictly read-only. */
export const getTheTrueTradeOrderBook = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({
    tickerId: z.string().regex(/^[A-Z0-9]+-PERP$/),
  }).parse(d))
  .handler(async ({ data }) => {
    try {
      return {
        ok: true as const,
        source: "TheTrueTrade",
        book: await fetchTheTrueTradeOrderBook(data.tickerId),
      };
    } catch (error) {
      return {
        ok: false as const,
        source: "TheTrueTrade",
        error: error instanceof Error ? error.message : "Order-book data is unavailable",
      };
    }
  });


/** Public Binance USD-M perpetual OHLCV for research/backtesting only. */
export const getBinanceFuturesCandles = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({
    symbol: z.string().regex(/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/),
    timeframe: z.enum(["5m", "15m", "1h", "4h", "1d"]),
    from: z.number().int().nonnegative(),
    to: z.number().int().positive(),
  }).refine((value) => value.to > value.from, "End time must be after start time").parse(d))
  .handler(async ({ data }) => {
    try {
      const candles = await fetchBinanceUsdMFuturesCandles(data.symbol, data.timeframe as Timeframe, data.from, data.to);
      return { ok: true as const, source: "Binance USD-M Futures", fetchedAt: Date.now(), candles };
    } catch (error) {
      return {
        ok: false as const,
        source: "Binance USD-M Futures",
        fetchedAt: Date.now(),
        candles: [],
        error: error instanceof Error ? error.message : "Candle data is unavailable",
      };
    }
  });


/** Read-only TheTrueTrade-only top-of-book quote; stale exchange snapshots fail closed. */
export const getPreferredMarketQuote = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({
    symbol: z.string().regex(/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/),
    side: z.enum(["buy", "sell"]).default("buy"),
  }).parse(d))
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, quote: await fetchPreferredQuote(data.symbol, { side: data.side }) };
    } catch (error) {
      return {
        ok: false as const,
        symbol: data.symbol,
        error: error instanceof Error ? error.message : "Market quote is unavailable",
      };
    }
  });
