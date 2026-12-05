import { describe, expect, it } from "vitest";

import { calculatePositionSize } from "./sizing";

const base = {
  equity: 10_000,
  entryPrice: 100,
  stopPrice: 95,
  side: "long" as const,
  riskPct: 1,
  maxPositionPct: 30,
  leverage: 2,
  maxLeverage: 5,
};

describe("risk-budget position sizing", () => {
  it("sizes quantity from the account risk budget and stop distance", () => {
    const result = calculatePositionSize(base);

    expect(result.allowed).toBe(true);
    if (!result.allowed) return;
    expect(result.quantity).toBeCloseTo(100 / (5 + (100 + 95) * 0.0004));
    expect(result.notional).toBeCloseTo(result.quantity * 100);
    expect(result.riskAmount).toBeLessThanOrEqual(100);
    expect(result.riskPct).toBeCloseTo(1);
    expect(result.estimatedMargin).toBeCloseTo(result.notional / 2);
    expect(result.cappedByPositionLimit).toBe(false);
  });

  it("caps quantity when the maximum notional is more restrictive than risk sizing", () => {
    const result = calculatePositionSize({ ...base, maxPositionPct: 10 });

    expect(result.allowed).toBe(true);
    if (!result.allowed) return;
    expect(result.quantity).toBe(10);
    expect(result.notional).toBe(1_000);
    expect(result.riskAmount).toBeCloseTo(10 * (5 + (100 + 95) * 0.0004));
    expect(result.cappedByPositionLimit).toBe(true);
  });

  it("rounds quantity down to the exchange step", () => {
    const result = calculatePositionSize({ ...base, qtyStep: 0.3 });

    expect(result.allowed).toBe(true);
    if (!result.allowed) return;
    expect(result.quantity).toBe(19.5);
    expect(result.riskAmount).toBeLessThanOrEqual(100);
  });

  it("rejects a quantity below the exchange minimum", () => {
    const result = calculatePositionSize({ ...base, minQty: 21 });

    expect(result).toEqual({
      allowed: false,
      quantity: 0,
      reason: "Calculated quantity is below the minimum tradable quantity",
    });
  });

  it.each([
    ["NaN equity", { equity: Number.NaN }],
    ["infinite entry", { entryPrice: Number.POSITIVE_INFINITY }],
    ["zero risk", { riskPct: 0 }],
    ["excessive leverage", { leverage: 10 }],
    ["invalid quantity step", { qtyStep: -0.1 }],
    ["wrong-side long stop", { stopPrice: 101 }],
  ])("fails closed for %s", (_label, patch) => {
    const result = calculatePositionSize({ ...base, ...patch });
    expect(result.allowed).toBe(false);
  });

  it("supports short positions with a protective stop above entry", () => {
    const result = calculatePositionSize({
      ...base,
      side: "short",
      stopPrice: 105,
    });

    expect(result.allowed).toBe(true);
    if (!result.allowed) return;
    expect(result.quantity).toBeCloseTo(100 / (5 + (100 + 105) * 0.0004));
    expect(result.riskAmount).toBeLessThanOrEqual(100);
  });
});
