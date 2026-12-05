import type { Candle, Timeframe } from "./types";
import { TIMEFRAME_MS } from "./types";

const BASE_URL = "https://fapi.binance.com";
const PAGE_LIMIT = 1_000;
const MAX_MARK_CANDLES = 3_000;
const MAX_FUNDING_EVENTS = 10_000;

export type HistoricalFundingEvent = {
  fundingTime: number;
  fundingRate: number; // decimal rate, e.g. 0.0001 = 0.01%
  markPrice: number;
};

type FetchLike = typeof fetch;

function numeric(value: unknown, field: string, allowZero = false): number {
  const parsed = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
    throw new Error(`Binance returned an invalid ${field}`);
  }
  return parsed;
}

function validateRange(symbol: string, from: number, to: number) {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid derivatives symbol");
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) {
    throw new Error("Invalid derivatives data time range");
  }
}

/** Historical mark-price OHLC. Use for liquidation triggers, not last-trade candles. */
export async function fetchBinanceMarkPriceCandles(
  symbol: string, timeframe: Timeframe, from: number, to: number, fetcher: FetchLike = fetch,
): Promise<Candle[]> {
  validateRange(symbol, from, to);
  const step = TIMEFRAME_MS[timeframe];
  if (!step) throw new Error("Unsupported mark-price timeframe");
  const pair = symbol.replace("/", "");
  const result: Candle[] = [];
  let cursor = from;
  while (cursor <= to && result.length < MAX_MARK_CANDLES) {
    const url = new URL(`${BASE_URL}/fapi/v1/markPriceKlines`);
    url.searchParams.set("symbol", pair);
    url.searchParams.set("interval", timeframe);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(to));
    url.searchParams.set("limit", String(Math.min(PAGE_LIMIT, MAX_MARK_CANDLES - result.length)));
    const response = await fetcher(url.toString(), { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Binance mark-price request failed (HTTP ${response.status})`);
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) throw new Error("Binance returned invalid mark-price candles");
    if (!payload.length) break;
    let last = -1;
    for (const row of payload) {
      if (!Array.isArray(row) || row.length < 7) throw new Error("Malformed mark-price candle");
      const t = row[0];
      if (!Number.isSafeInteger(t) || t < cursor || t > to || t <= last) throw new Error("Unordered or out-of-range mark-price candles");
      const o = numeric(row[1], "mark open"), h = numeric(row[2], "mark high");
      const l = numeric(row[3], "mark low"), c = numeric(row[4], "mark close");
      if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) throw new Error("Inconsistent mark-price OHLC");
      result.push({ t, o, h, l, c, v: 0 });
      last = t;
    }
    if (payload.length < Math.min(PAGE_LIMIT, MAX_MARK_CANDLES - (result.length - payload.length))) break;
    if (last + step <= cursor) throw new Error("Mark-price pagination did not advance");
    cursor = last + step;
  }
  return result;
}

/** Actual historical USD-M funding settlements, including settlement mark price. */
export async function fetchBinanceFundingHistory(
  symbol: string, from: number, to: number, fetcher: FetchLike = fetch,
): Promise<HistoricalFundingEvent[]> {
  validateRange(symbol, from, to);
  const pair = symbol.replace("/", "");
  const result: HistoricalFundingEvent[] = [];
  let cursor = from;
  while (cursor <= to && result.length < MAX_FUNDING_EVENTS) {
    const url = new URL(`${BASE_URL}/fapi/v1/fundingRate`);
    url.searchParams.set("symbol", pair);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(to));
    url.searchParams.set("limit", String(Math.min(PAGE_LIMIT, MAX_FUNDING_EVENTS - result.length)));
    const response = await fetcher(url.toString(), { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Binance funding-history request failed (HTTP ${response.status})`);
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) throw new Error("Binance returned invalid funding history");
    if (!payload.length) break;
    let last = -1;
    for (const row of payload) {
      if (!row || typeof row !== "object") throw new Error("Malformed funding event");
      const item = row as Record<string, unknown>;
      const fundingTime = item.fundingTime;
      if (!Number.isSafeInteger(fundingTime) || (fundingTime as number) < cursor || (fundingTime as number) > to || (fundingTime as number) < last) {
        throw new Error("Unordered or out-of-range funding events");
      }
      const fundingRate = typeof item.fundingRate === "number" || typeof item.fundingRate === "string" ? Number(item.fundingRate) : Number.NaN;
      if (!Number.isFinite(fundingRate) || Math.abs(fundingRate) > 1) throw new Error("Binance returned an invalid funding rate");
      const markPrice = numeric(item.markPrice, "funding mark price");
      const previous = result[result.length - 1];
      if (previous?.fundingTime === fundingTime) {
        if (Math.abs(previous.markPrice - markPrice) > Math.max(1e-8, markPrice * 1e-8)) {
          throw new Error("Funding components at the same settlement have inconsistent mark prices");
        }
        previous.fundingRate += fundingRate;
      } else {
        result.push({ fundingTime: fundingTime as number, fundingRate, markPrice });
      }
      last = fundingTime as number;
    }
    if (payload.length < PAGE_LIMIT) break;
    if (last + 1 <= cursor) throw new Error("Funding pagination did not advance");
    cursor = last + 1;
  }
  return result;
}
