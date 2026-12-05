import { aggregate, atr, bollinger, ema, macd, rsi, sma, supportResistance } from "./indicators";
import { detectMarketRegime } from "./regime";
import type { Candle, Signal, StrategyParams } from "./types";

/**
 * Deterministic multi-indicator strategy. Each component votes between -1 (bearish)
 * and +1 (bullish); the weighted sum becomes a 0-100 setup score. This is a rules
 * engine, not a prediction: a high score does not mean a trade will be profitable.
 */
export function evaluate(candles: Candle[], p: StrategyParams, higherTimeframeCandles?: Candle[]): Signal {
  const last = candles[candles.length - 1];
  const rawPrice = last?.c;
  const price = typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;
  const empty = (reason: string): Signal => ({
    side: "none",
    score: 0,
    reasons: [reason],
    price,
    stop: null,
    takeProfit: null,
    htfTrend: "flat",
  });

  if (!Array.isArray(candles) || !p || typeof p !== "object") return empty("Invalid market data or strategy settings");
  if (!isValidStrategy(p)) return empty("Invalid strategy settings; signal generation blocked");
  if (!isValidCandles(candles)) return empty("Invalid OHLCV candle data; signal generation blocked");
  if (candles.length === 0) return empty("Not enough data");

  const minimumBars = Math.max(p.emaSlow, p.macdSlow + p.macdSignal, p.bbPeriod, p.srLookback, p.rsiPeriod, p.atrPeriod, p.volumePeriod) + 2;
  if (candles.length < minimumBars) return empty("Not enough data");

  const closes = candles.map((c) => c.c);
  const i = closes.length - 1;
  const reasons: string[] = [];
  let vote = 0;
  let weight = 0;
  const add = (v: number, w: number, why: string) => {
    vote += v * w;
    weight += w;
    if (v !== 0) reasons.push(why);
  };

  const ef = ema(closes, p.emaFast)[i];
  const es = ema(closes, p.emaSlow)[i];
  if (ef == null || es == null) return empty("EMA values are unavailable");
  add(ef > es ? 1 : -1, 2, ef > es ? `EMA${p.emaFast} above EMA${p.emaSlow} (uptrend)` : `EMA${p.emaFast} below EMA${p.emaSlow} (downtrend)`);

  const r = rsi(closes, p.rsiPeriod)[i];
  if (r == null || !Number.isFinite(r)) return empty("RSI value is unavailable");
  if (r < p.rsiOversold) add(1, 1, `RSI ${r.toFixed(1)} oversold`);
  else if (r > p.rsiOverbought) add(-1, 1, `RSI ${r.toFixed(1)} overbought`);
  else add(r > 50 ? 0.4 : -0.4, 1, `RSI ${r.toFixed(1)} ${r > 50 ? "bullish" : "bearish"} momentum`);

  const m = macd(closes, p.macdFast, p.macdSlow, p.macdSignal);
  const h = m.hist[i];
  const hp = m.hist[i - 1];
  if (h == null || hp == null || !Number.isFinite(h) || !Number.isFinite(hp)) return empty("MACD values are unavailable");
  const histogramExpanding = h > 0 ? h > hp : h < hp;
  add(h > 0 ? (h > hp ? 1 : 0.5) : h < hp ? -1 : -0.5, 1.5, `MACD histogram ${h > 0 ? "positive" : "negative"}${histogramExpanding ? " and expanding" : ""}`);

  const bb = bollinger(closes, p.bbPeriod, p.bbStdDev);
  const up = bb.upper[i];
  const lo = bb.lower[i];
  if (up == null || lo == null || !Number.isFinite(up) || !Number.isFinite(lo)) return empty("Bollinger values are unavailable");
  if (price <= lo) add(1, 1, "Price at/below lower Bollinger Band");
  else if (price >= up) add(-1, 1, "Price at/above upper Bollinger Band");
  else add(0, 1, "");

  const vAvg = sma(candles.map((c) => c.v), p.volumePeriod)[i];
  if (vAvg == null || !Number.isFinite(vAvg)) return empty("Volume average is unavailable");
  const volOk = vAvg > 0 && last.v >= vAvg * p.volumeMultiplier;
  if (volOk) reasons.push(`Volume ${(last.v / vAvg).toFixed(2)}x average confirms move`);

  const sr = supportResistance(candles, p.srLookback);
  if (sr.support == null || sr.resistance == null || !Number.isFinite(sr.support) || !Number.isFinite(sr.resistance)) return empty("Support/resistance values are unavailable");
  const range = sr.resistance - sr.support || 1;
  const pos = (price - sr.support) / range;
  if (pos < 0.15) add(1, 1, "Near support");
  else if (pos > 0.85) add(-1, 1, "Near resistance");
  else add(0, 1, "");

  const htf = higherTimeframeCandles === undefined ? aggregate(candles, p.htfMultiplier) : higherTimeframeCandles;
  if (higherTimeframeCandles !== undefined && (!isValidCandles(htf) || htf.length < p.emaSlow)) {
    return empty("Independent higher-timeframe feed is invalid or has insufficient closed candles; NO_TRADE");
  }
  const hc = htf.map((c) => c.c);
  const hf = ema(hc, p.emaFast)[hc.length - 1];
  const hs = ema(hc, p.emaSlow)[hc.length - 1];
  const htfTrend: Signal["htfTrend"] = hf == null || hs == null ? "flat" : hf > hs ? "up" : "down";
  reasons.push(higherTimeframeCandles === undefined ? `Higher timeframe (${p.htfMultiplier}x) trend: ${htfTrend}` : `Independent higher-timeframe trend: ${htfTrend}`);

  const norm = weight ? vote / weight : 0;
  const direction = norm >= 0 ? "long" : "short";
  let score = Math.abs(norm) * 100;
  if (volOk) score = Math.min(100, score + 10);
  const htfAgrees = (direction === "long" && htfTrend === "up") || (direction === "short" && htfTrend === "down");
  if (!htfAgrees) score *= p.requireHtfConfirmation ? 0 : 0.7;
  score = Math.round(score);

  const a = atr(candles, p.atrPeriod)[i];
  if (a == null || !Number.isFinite(a) || a <= 0) return empty("ATR value is unavailable");
  const regime = detectMarketRegime(candles, p.atrPeriod, p.emaFast, p.emaSlow);
  if (regime.state === "insufficient_data") return empty("Market regime unavailable; NO_TRADE");
  reasons.push(`Market regime: ${regime.state.replaceAll("_", " ")} (ATR ${regime.atrPct.toFixed(2)}%)`);
  if (regime.state === "high_volatility") return { ...empty("High volatility regime; entries blocked until volatility normalizes"), reasons };
  const regimeThreshold = Math.min(100, p.minScore + (regime.state === "range" ? 10 : 0));
  const side: Signal["side"] = score >= regimeThreshold ? direction : "none";
  if (regime.state === "range" && side === "none") reasons.push(`Range filter: score must reach ${regimeThreshold}`);
  if (side === "none" && p.requireHtfConfirmation && !htfAgrees) reasons.push("Blocked: higher timeframe does not confirm");
  const stop = side === "none" ? null : side === "long" ? price - a * p.atrStopMult : price + a * p.atrStopMult;
  const takeProfit = side === "none" ? null : side === "long" ? price + a * p.atrTakeProfitMult : price - a * p.atrTakeProfitMult;
  if (side !== "none" && (!Number.isFinite(stop) || !Number.isFinite(takeProfit) || stop <= 0 || takeProfit <= 0)) {
    return empty("Calculated stop or take-profit is invalid");
  }
  return { side, score, reasons, price, stop, takeProfit, htfTrend };
}

function isValidStrategy(p: StrategyParams): boolean {
  const integerPeriods = [p.emaFast, p.emaSlow, p.rsiPeriod, p.macdFast, p.macdSlow, p.macdSignal, p.bbPeriod, p.atrPeriod, p.volumePeriod, p.srLookback, p.htfMultiplier];
  if (!integerPeriods.every((n) => Number.isInteger(n) && n >= 1)) return false;
  const numeric = [p.rsiOverbought, p.rsiOversold, p.bbStdDev, p.volumeMultiplier, p.minScore, p.atrStopMult, p.atrTakeProfitMult];
  if (!numeric.every(Number.isFinite)) return false;
  return (
    p.emaFast < p.emaSlow &&
    p.macdFast < p.macdSlow &&
    p.rsiOversold >= 0 &&
    p.rsiOverbought <= 100 &&
    p.rsiOversold < p.rsiOverbought &&
    p.bbPeriod >= 2 &&
    p.bbStdDev > 0 &&
    p.volumeMultiplier > 0 &&
    p.minScore >= 0 && p.minScore <= 100 &&
    p.atrStopMult > 0 &&
    p.atrTakeProfitMult > 0 &&
    typeof p.requireHtfConfirmation === "boolean"
  );
}

function isValidCandles(candles: Candle[]): boolean {
  if (!Array.isArray(candles)) return false;
  let previousTime = -Infinity;
  for (const c of candles) {
    if (!c || ![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite)) return false;
    if (c.t < 0 || c.t <= previousTime || c.o <= 0 || c.h <= 0 || c.l <= 0 || c.c <= 0 || c.v < 0) return false;
    if (c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c, c.h)) return false;
    previousTime = c.t;
  }
  return true;
}
