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

/** Aggregate candles into a higher timeframe (groups of n). */
export function aggregate(candles: Candle[], n: number): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i + n <= candles.length; i += n) {
    const g = candles.slice(i, i + n);
    const first = g[0]!;
    const last = g[g.length - 1]!;
    out.push({
      t: first.t,
      o: first.o,
      c: last.c,
      h: Math.max(...g.map((x) => x.h)),
      l: Math.min(...g.map((x) => x.l)),
      v: g.reduce((s, x) => s + x.v, 0),
    });
  }
  return out;
}