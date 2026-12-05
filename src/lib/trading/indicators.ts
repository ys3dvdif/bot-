import type { Candle } from "./types";

export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0;
    if (i >= period) sum -= values[i - period] ?? 0;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  const k = 2 / (period + 1);
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (i < period - 1) {
      out.push(null);
      continue;
    }
    if (prev === null) {
      let s = 0;
      for (let j = i - period + 1; j <= i; j++) s += values[j] ?? 0;
      prev = s / period;
    } else {
      prev = v * k + prev * (1 - k);
    }
    out.push(prev);
  }
  return out;
}

/** Wilder RSI */
export function rsi(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [null];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < values.length; i++) {
    const ch = (values[i] ?? 0) - (values[i - 1] ?? 0);
    const g = Math.max(ch, 0);
    const l = Math.max(-ch, 0);
    if (i <= period) {
      avgGain += g / period;
      avgLoss += l / period;
      out.push(i === period ? toRsi(avgGain, avgLoss) : null);
    } else {
      avgGain = (avgGain * (period - 1) + g) / period;
      avgLoss = (avgLoss * (period - 1) + l) / period;
      out.push(toRsi(avgGain, avgLoss));
    }
  }
  return out;
}
function toRsi(g: number, l: number) {
  if (l === 0) return g === 0 ? 50 : 100;
  return 100 - 100 / (1 + g / l);
}

export function macd(values: number[], fast: number, slow: number, signal: number) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => {
    const a = f[i];
    const b = s[i];
    return a != null && b != null ? a - b : null;
  });
  const firstIdx = line.findIndex((x) => x !== null);
  const sig: (number | null)[] = line.map(() => null);
  if (firstIdx >= 0) {
    const compact = line.slice(firstIdx).map((x) => x ?? 0);
    const e = ema(compact, signal);
    e.forEach((v, j) => (sig[firstIdx + j] = v));
  }
  const hist = line.map((l, i) => {
    const g = sig[i];
    return l != null && g != null ? l - g : null;
  });
  return { line, signal: sig, hist };
}

export function bollinger(values: number[], period: number, mult: number) {
  const mid = sma(values, period);
  const upper: (number | null)[] = [];
  const lower: (number | null)[] = [];
  for (let i = 0; i < values.length; i++) {
    const m = mid[i];
    if (m == null) {
      upper.push(null);
      lower.push(null);
      continue;
    }
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += ((values[j] ?? 0) - m) ** 2;
    const sd = Math.sqrt(v / period);
    upper.push(m + mult * sd);
    lower.push(m - mult * sd);
  }
  return { mid, upper, lower };
}

export function atr(candles: Candle[], period: number): (number | null)[] {
  const tr = candles.map((c, i) => {
    const prev = candles[i - 1];
    if (!prev) return c.h - c.l;
    return Math.max(c.h - c.l, Math.abs(c.h - prev.c), Math.abs(c.l - prev.c));
  });
  const out: (number | null)[] = [];
  let prev: number | null = null;
  for (let i = 0; i < tr.length; i++) {
    if (i < period - 1) {
      out.push(null);
      continue;
    }
    if (prev === null) {
      let s = 0;
      for (let j = 0; j < period; j++) s += tr[j] ?? 0;
      prev = s / period;
    } else prev = (prev * (period - 1) + (tr[i] ?? 0)) / period;
    out.push(prev);
  }
  return out;
}

export function supportResistance(candles: Candle[], lookback: number) {
  const slice = candles.slice(-lookback - 1, -1);
  if (slice.length === 0) return { support: null, resistance: null };
  return {
    support: Math.min(...slice.map((c) => c.l)),
    resistance: Math.max(...slice.map((c) => c.h)),
  };
}

/**
 * Aggregate only complete, epoch-aligned higher-timeframe candles.
 * Partial buckets and buckets with missing/out-of-order sub-candles are
 * discarded so a backtest window never shifts HTF boundaries or uses a
 * still-forming higher-timeframe candle.
 */
function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const remainder = x % y;
    x = y;
    y = remainder;
  }
  return x;
}

export function aggregate(candles: Candle[], n: number): Candle[] {
  if (!Number.isInteger(n) || n < 1 || candles.length < n) return [];
  const deltas = candles.slice(1).map((c, i) => c.t - candles[i]!.t).filter((d) => Number.isSafeInteger(d) && d > 0);
  if (deltas.length === 0) return [];
  // GCD recovers the base interval even when every observed gap contains
  // multiple missing bars; taking the minimum gap would mis-size HTF buckets.
  const step = deltas.reduce((base, delta) => greatestCommonDivisor(base, delta));
  if (!Number.isSafeInteger(step) || step <= 0 || !Number.isSafeInteger(step * n)) return [];
  const width = step * n;

  const buckets = new Map<number, Map<number, Candle>>();
  for (const candle of candles) {
    if (!Number.isSafeInteger(candle.t)) continue;
    const bucketStart = Math.floor(candle.t / width) * width;
    const offset = candle.t - bucketStart;
    if (offset % step !== 0) continue;
    const index = offset / step;
    if (index < 0 || index >= n) continue;
    const bucket = buckets.get(bucketStart) ?? new Map<number, Candle>();
    bucket.set(index, candle);
    buckets.set(bucketStart, bucket);
  }

  const result: Candle[] = [];
  for (const [bucketStart, bucket] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    if (bucket.size !== n) continue;
    const group = Array.from({ length: n }, (_, index) => bucket.get(index));
    if (group.some((candle) => candle == null)) continue;
    const complete = group as Candle[];
    const first = complete[0]!;
    const last = complete[n - 1]!;
    result.push({
      t: bucketStart,
      o: first.o,
      c: last.c,
      h: Math.max(...complete.map((c) => c.h)),
      l: Math.min(...complete.map((c) => c.l)),
      v: complete.reduce((sum, c) => sum + c.v, 0),
    });
  }
  return result;
}
