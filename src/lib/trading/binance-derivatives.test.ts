import { describe, expect, it, vi } from "vitest";
import { fetchBinanceFundingHistory, fetchBinanceLeverageBrackets, fetchBinanceMarkPriceCandles } from "./binance-derivatives";

function response(payload: unknown, ok = true, status = 200) {
  return {
    ok, status, json: async () => payload,
  } as Response;
}

describe("Binance USD-M historical derivatives data", () => {
  it("parses signed funding rates with the settlement mark price", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([
      { symbol: "BTCUSDT", fundingTime: 1_700_000_000_000, fundingRate: "-0.0001", markPrice: "42000.5" },
      { symbol: "BTCUSDT", fundingTime: 1_700_028_800_000, fundingRate: "0.0002", markPrice: "42100" },
    ]));
    const result = await fetchBinanceFundingHistory("BTC/USDT", 1_699_999_000_000, 1_700_030_000_000, fetcher);
    expect(result).toEqual([
      { fundingTime: 1_700_000_000_000, fundingRate: -0.0001, markPrice: 42_000.5 },
      { fundingTime: 1_700_028_800_000, fundingRate: 0.0002, markPrice: 42_100 },
    ]);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("/fapi/v1/fundingRate");
  });

  it("combines regular and special funding components at one settlement timestamp", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([
      { fundingTime: 1_700_000_000_000, fundingRate: "0.0001", markPrice: "42000" },
      { fundingTime: 1_700_000_000_000, fundingRate: "-0.00002", markPrice: "42000" },
    ]));
    const result = await fetchBinanceFundingHistory("BTC/USDT", 1_699_999_000_000, 1_700_000_100_000, fetcher);
    expect(result).toHaveLength(1);
    expect(result[0]?.fundingRate).toBeCloseTo(0.00008);
  });

  it("parses mark-price OHLC and uses the requested interval", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([
      [1_700_000_000_000, "100", "105", "98", "102", "0", 1_700_000_299_999, "0", 1, "0", "0", "0"],
    ]));
    const result = await fetchBinanceMarkPriceCandles("ETH/USDT", "5m", 1_700_000_000_000, 1_700_000_300_000, fetcher);
    expect(result[0]).toEqual({ t: 1_700_000_000_000, o: 100, h: 105, l: 98, c: 102, v: 0 });
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("/fapi/v1/markPriceKlines");
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("interval=5m");
  });

  it("rejects unordered funding events and malformed mark candles", async () => {
    const fundingFetcher = vi.fn().mockResolvedValue(response([
      { fundingTime: 1_700_000_000_001, fundingRate: "0.001", markPrice: "100" },
      { fundingTime: 1_700_000_000_000, fundingRate: "0.001", markPrice: "100" },
    ]));
    await expect(fetchBinanceFundingHistory("BTC/USDT", 1_700_000_000_000, 1_700_000_100_000, fundingFetcher))
      .rejects.toThrow("Unordered or out-of-range");

    const markFetcher = vi.fn().mockResolvedValue(response([
      [1_700_000_000_000, "100", "99", "98", "102", "0", 1_700_000_299_999],
    ]));
    await expect(fetchBinanceMarkPriceCandles("BTC/USDT", "5m", 1_700_000_000_000, 1_700_000_300_000, markFetcher))
      .rejects.toThrow("Inconsistent mark-price OHLC");
  });

  it("fails closed on HTTP errors and invalid funding rates", async () => {
    const failed = vi.fn().mockResolvedValue(response({}, false, 429));
    await expect(fetchBinanceFundingHistory("BTC/USDT", 1_700_000_000_000, 1_700_000_100_000, failed))
      .rejects.toThrow("HTTP 429");

    const invalid = vi.fn().mockResolvedValue(response([
      { fundingTime: 1_700_000_000_000, fundingRate: "NaN", markPrice: "100" },
    ]));
    await expect(fetchBinanceFundingHistory("BTC/USDT", 1_700_000_000_000, 1_700_000_100_000, invalid))
      .rejects.toThrow("invalid funding rate");
  });
});


describe("Binance account leverage brackets", () => {
  it("parses the signed read-only leverage bracket response", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([{
      symbol: "BTCUSDT",
      brackets: [
        { notionalFloor: 0, notionalCap: 50_000, maintMarginRatio: 0.004, cum: 0, initialLeverage: 125 },
        { notionalFloor: 50_000, notionalCap: 250_000, maintMarginRatio: 0.005, cum: 50, initialLeverage: 100 },
      ],
    }]));
    const result = await fetchBinanceLeverageBrackets("BTC/USDT", "read-only-key", "test-secret", fetcher, 1_700_000_000_000);
    expect(result.brackets).toHaveLength(2);
    expect(result.brackets[1]?.maintenanceAmount).toBe(50);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("/fapi/v1/leverageBracket");
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ "X-MBX-APIKEY": "read-only-key" });
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("signature=");
  });

  it("rejects adjusted bracket multipliers and incomplete credentials", async () => {
    const adjusted = vi.fn().mockResolvedValue(response([{
      symbol: "BTCUSDT", notionalCoef: 1.5,
      brackets: [{ notionalFloor: 0, notionalCap: 50_000, maintMarginRatio: 0.004, cum: 0, initialLeverage: 125 }],
    }]));
    await expect(fetchBinanceLeverageBrackets("BTC/USDT", "key", "secret", adjusted, 1_700_000_000_000))
      .rejects.toThrow("multipliers are not yet supported");
    await expect(fetchBinanceLeverageBrackets("BTC/USDT", "", "secret", adjusted, 1_700_000_000_000))
      .rejects.toThrow("credentials are incomplete");
  });
});
