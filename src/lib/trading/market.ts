import { TIMEFRAME_MS, type Candle, type Timeframe } from "./types";

/**
 * Deterministic synthetic market data for paper trading and backtests until a real
 * exchange adapter supplies OHLCV. Same inputs always produce the same candles.
 */
export const SYMBOLS = [
  { symbol: "BTC/USDT", base: 64000, vol: 0.006 },
  { symbol: "ETH/USDT", base: 3200, vol: 0.008 },
  { symbol: "SOL/USDT", base: 145, vol: 0.012 },
  { symbol: "BNB/USDT", base: 580, vol: 0.007 },
  { symbol: "XRP/USDT", base: 0.52, vol: 0.01 },
  { symbol: "DOGE/USDT", base: 0.13, vol: 0.014 },
] as const;

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function generateCandles(symbol: string, tf: Timeframe, from: number, to: number): Candle[] {
  const info = SYMBOLS.find((s) => s.symbol === symbol) ?? SYMBOLS[0];
  const step = TIMEFRAME_MS[tf];
  const scale = Math.sqrt(step / TIMEFRAME_MS["1h"]);
  const start = Math.floor(from / step) * step;
  const rand = rng(hash(symbol + tf) ^ Math.floor(start / step));
  const out: Candle[] = [];
  let price: number = info.base;
  let drift = 0;
  for (let t = start; t <= to; t += step) {
    if (rand() < 0.03) drift = (rand() - 0.5) * info.vol * 0.6;
    const ret = drift + (rand() - 0.5) * 2 * info.vol * scale;
    const o = price;
    const c = Math.max(o * (1 + ret), info.base * 0.05);
    const h = Math.max(o, c) * (1 + rand() * info.vol * scale * 0.6);
    const l = Math.min(o, c) * (1 - rand() * info.vol * scale * 0.6);
    const v = (500 + rand() * 1500) * (1 + Math.abs(ret) * 60);
    out.push({ t, o, h, l, c, v });
    price = c;
  }
  return out;
}

/** Next simulated tick for the live paper feed. */
export function nextCandle(prev: Candle, step: number, vol: number, r: () => number): Candle {
  const ret = (r() - 0.5) * 2 * vol;
  const o = prev.c;
  const c = o * (1 + ret);
  return { t: prev.t + step, o, c, h: Math.max(o, c) * (1 + r() * vol * 0.5), l: Math.min(o, c) * (1 - r() * vol * 0.5), v: 500 + r() * 2000 };
}