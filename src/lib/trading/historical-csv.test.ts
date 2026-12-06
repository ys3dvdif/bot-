import { describe, expect, it } from "vitest";
import { parseHistoricalCandlesCsv } from "./historical-csv";

function csv(rows = 100) {
  return ["timestamp,open,high,low,close,volume", ...Array.from({ length: rows }, (_, i) => {
    const t = 1_700_000_000 + i * 3600;
    return `${t},100,102,99,101,25`;
  })].join("\n");
}

describe("historical OHLCV CSV parser", () => {
  it("parses unix-second timestamps and normalizes them to milliseconds", () => {
    const candles = parseHistoricalCandlesCsv(csv());
    expect(candles).toHaveLength(100);
    expect(candles[0]!.t).toBe(1_700_000_000_000);
    expect(candles[99]!.v).toBe(25);
  });

  it("accepts ISO timestamps and case-insensitive headers", () => {
    const rows = ["TIME,OPEN,HIGH,LOW,CLOSE,VOLUME", ...Array.from({ length: 100 }, (_, i) =>
      `${new Date(Date.UTC(2024, 0, 1, i)).toISOString()},100,102,99,101,1`)];
    expect(parseHistoricalCandlesCsv(rows.join("\n"))).toHaveLength(100);
  });

  it("rejects missing columns, invalid OHLC and out-of-order timestamps", () => {
    expect(() => parseHistoricalCandlesCsv(["time,open,close", ...Array.from({ length: 100 }, () => "1,2,3")].join("\n"))).toThrow(/header must include/);
    const invalid = csv().replace("1700000000,100,102,99,101,25", "1700000000,100,98,99,101,25");
    expect(() => parseHistoricalCandlesCsv(invalid)).toThrow(/Invalid OHLCV/);
    const unordered = csv().replace("1700003600,100,102,99,101,25", "1700000000,100,102,99,101,25");
    expect(() => parseHistoricalCandlesCsv(unordered)).toThrow(/strictly increasing/);
  });
});
