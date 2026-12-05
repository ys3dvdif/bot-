import type { Candle, Timeframe } from "./types";
import { TIMEFRAME_MS } from "./types";

const BASE_URL = "https://fapi.binance.com";
const PAGE_LIMIT = 1_500;
const MAX_CANDLES = 3_000;
const INTERVALS: Record<Timeframe, string> = {
  "5m": "5m",
  "15m": "15m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
};

type FetchLike = typeof fetch;

function positive(value: unknown, field: string): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`Binance returned an invalid ${field}`);
  return parsed;
}

/** Public USDⓈ-M perpetual OHLCV. Read-only market data; no credentials or order methods. */
export async function fetchBinanceUsdMFuturesCandles(
  symbol: string,
  timeframe: Timeframe,
  from: number,
  to: number,
  fetcher: FetchLike = fetch,
): Promise<Candle[]> {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid candle symbol");
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) {
    throw new Error("Invalid candle time range");
  }
  const step = TIMEFRAME_MS[timeframe];
  if (!step || !INTERVALS[timeframe]) throw new Error("Unsupported candle timeframe");
  const pair = symbol.replace("/", "");
  const candles: Candle[] = [];
  let cursor = from;

  while (cursor <= to && candles.length < MAX_CANDLES) {
    const url = new URL(`${BASE_URL}/fapi/v1/klines`);
    url.searchParams.set("symbol", pair);
    url.searchParams.set("interval", INTERVALS[timeframe]);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(to));
    url.searchParams.set("limit", String(Math.min(PAGE_LIMIT, MAX_CANDLES - candles.length)));
    const response = await fetcher(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Binance USD-M candle request failed (HTTP ${response.status})`);
    }
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) throw new Error("Binance returned an invalid candle response");
    if (payload.length === 0) break;

    let lastTimestamp = -1;
    for (const row of payload) {
      if (!Array.isArray(row) || row.length < 6) throw new Error("Binance returned a malformed candle");
      const timestamp = row[0];
      if (!Number.isSafeInteger(timestamp) || timestamp < cursor || timestamp > to || timestamp <= lastTimestamp) {
        throw new Error("Binance returned unordered or out-of-range candles");
      }
      const o = positive(row[1], "open");
      const h = positive(row[2], "high");
      const l = positive(row[3], "low");
      const c = positive(row[4], "close");
      const v = typeof row[5] === "number" || typeof row[5] === "string" ? Number(row[5]) : Number.NaN;
      if (!Number.isFinite(v) || v < 0 || h < Math.max(o, c) || l > Math.min(o, c) || h < l) {
        throw new Error("Binance returned inconsistent OHLCV values");
      }
      candles.push({ t: timestamp, o, h, l, c, v });
      lastTimestamp = timestamp;
    }
    if (payload.length < Math.min(PAGE_LIMIT, MAX_CANDLES - (candles.length - payload.length))) break;
    const next = lastTimestamp + step;
    if (next <= cursor) throw new Error("Binance candle pagination did not advance");
    cursor = next;
  }
  return candles;
}
