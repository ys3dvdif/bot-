import type { Candle } from "./types";

function parseTimestamp(value: string): number {
  const numeric = Number(value);
  const timestamp = value.trim() !== "" && Number.isFinite(numeric)
    ? (numeric < 1_000_000_000_000 ? numeric * 1000 : numeric)
    : Date.parse(value);
  if (!Number.isFinite(timestamp) || timestamp < 0) throw new RangeError(`Invalid candle timestamp: ${value}`);
  return timestamp;
}

/** Parse a strict OHLCV CSV export. Header names are case-insensitive. */
export function parseHistoricalCandlesCsv(csv: string): Candle[] {
  if (typeof csv !== "string" || !csv.trim()) throw new TypeError("CSV file is empty");
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (lines.length < 101) throw new RangeError("At least 100 data candles are required");
  const headers = lines[0]!.split(",").map((value) => value.trim().toLowerCase().replaceAll(/["']/g, ""));
  const aliases: Record<string, string[]> = {
    t: ["t", "time", "timestamp", "date", "datetime", "open_time"],
    o: ["o", "open"], h: ["h", "high"], l: ["l", "low"],
    c: ["c", "close"], v: ["v", "volume", "vol"],
  };
  const index = Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key, headers.findIndex((header) => names.includes(header))])) as Record<"t" | "o" | "h" | "l" | "c" | "v", number>;
  if (Object.values(index).some((value) => value < 0)) {
    throw new TypeError("CSV header must include timestamp/time, open, high, low, close and volume columns");
  }
  const candles: Candle[] = [];
  for (let row = 1; row < lines.length; row++) {
    if (!lines[row]!.trim()) continue;
    const values = lines[row]!.split(",").map((value) => value.trim().replace(/^["']|["']$/g, ""));
    const candle: Candle = {
      t: parseTimestamp(values[index.t] ?? ""),
      o: Number(values[index.o]), h: Number(values[index.h]),
      l: Number(values[index.l]), c: Number(values[index.c]), v: Number(values[index.v]),
    };
    if (![candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite) ||
      candle.o <= 0 || candle.h <= 0 || candle.l <= 0 || candle.c <= 0 || candle.v < 0 ||
      candle.h < Math.max(candle.o, candle.c, candle.l) ||
      candle.l > Math.min(candle.o, candle.c, candle.h)) {
      throw new RangeError(`Invalid OHLCV values on CSV row ${row + 1}`);
    }
    if (candles.length && candle.t <= candles[candles.length - 1]!.t) {
      throw new RangeError(`CSV timestamps must be strictly increasing (row ${row + 1})`);
    }
    candles.push(candle);
  }
  if (candles.length < 100) throw new RangeError("At least 100 valid data candles are required");
  if (candles.length > 100_000) throw new RangeError("CSV is too large; maximum is 100,000 candles");
  return candles;
}
