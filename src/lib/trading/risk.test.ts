import { describe, expect, it } from "vitest";

import { checkOrder, defaultStops } from "./risk";
import { DEFAULT_RISK, type OrderRequest } from "./types";

const order: OrderRequest = {
  symbol: "BTC/USDT",
  side: "long",
  qty: 0.001,
  price: 50_000,
  leverage: 2,
  stopLoss: 49_000,
  takeProfit: 52_000,
  confirmed: true,
};

const context = {
  mode: "paper" as const,
  liveConfigured: false,
  equity: 10_000,
  dayStartEquity: 10_000,
  openPositions: [],
  lastTradeAt: null,
  now: 1_000_000,
};

describe("risk engine", () => {
  it("allows a valid paper order within configured limits", () => {
    expect(checkOrder(order, DEFAULT_RISK, context)).toEqual({ allowed: true, violations: [] });
  });

  it.each([
    ["NaN quantity", { qty: Number.NaN }],
    ["infinite quantity", { qty: Number.POSITIVE_INFINITY }],
    ["NaN price", { price: Number.NaN }],
    ["infinite leverage", { leverage: Number.POSITIVE_INFINITY }],
    ["NaN stop-loss", { stopLoss: Number.NaN }],
    ["infinite take-profit", { takeProfit: Number.POSITIVE_INFINITY }],
  ])("rejects %s", (_label, patch) => {
    const result = checkOrder({ ...order, ...patch }, DEFAULT_RISK, context);
    expect(result.allowed).toBe(false);
    expect(result.violations.length).toBeGreaterThan(0);
  });

  it("rejects invalid account equity instead of allowing NaN comparisons to pass", () => {
    const result = checkOrder(order, DEFAULT_RISK, { ...context, equity: Number.NaN });
    expect(result.allowed).toBe(false);
    expect(result.violations).toContain("Account equity must be a finite positive number");
  });

  it("rejects invalid risk settings", () => {
    const result = checkOrder(order, { ...DEFAULT_RISK, maxPositionPct: Number.NaN }, context);
    expect(result.allowed).toBe(false);
    expect(result.violations).toContain("Maximum position percentage must be a finite number");
  });

  it("includes estimated entry and stop-exit fees in the planned risk cap", () => {
    const feeExceeding = { ...order, qty: 0.0197, price: 100, stopLoss: 95 };
    const feeContext = { ...context, equity: 100 };
    const result = checkOrder(feeExceeding, { ...DEFAULT_RISK, maxPositionPct: 100, maxRiskPerTradePct: 1 }, feeContext);
    expect(result.allowed).toBe(false);
    expect(result.violations.some((message) => message.includes("including estimated round-trip fees"))).toBe(true);
  });

  it("rejects a take-profit on the wrong side of entry", () => {
    const result = checkOrder({ ...order, takeProfit: 49_500 }, DEFAULT_RISK, context);
    expect(result.allowed).toBe(false);
    expect(result.violations).toContain("Take-profit is on the wrong side of entry");
  });

  it("rejects an order that exceeds the notional limit", () => {
    const result = checkOrder({ ...order, qty: 0.1 }, DEFAULT_RISK, context);
    expect(result.allowed).toBe(false);
    expect(result.violations.some((message) => message.includes("exceeds max"))).toBe(true);
  });

  it("rejects live orders until live trading is explicitly configured", () => {
    const result = checkOrder(order, DEFAULT_RISK, { ...context, mode: "live" });
    expect(result.allowed).toBe(false);
    expect(result.violations).toContain("Live order execution is not implemented; paper mode only");
  });

  it("calculates protective stop levels for both sides", () => {
    expect(defaultStops("long", 100, DEFAULT_RISK)).toEqual({ stopLoss: 98, takeProfit: 104 });
    expect(defaultStops("short", 100, DEFAULT_RISK)).toEqual({ stopLoss: 102, takeProfit: 96 });
  });

  it("throws rather than creating invalid default stops", () => {
    expect(() => defaultStops("long", Number.NaN, DEFAULT_RISK)).toThrow(RangeError);
    expect(() => defaultStops("long", 100, { ...DEFAULT_RISK, stopLossPct: 100 })).toThrow(RangeError);
  });
});
