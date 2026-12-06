import { describe, expect, it } from "vitest";
import { calculateTieredLiquidationPrice, selectMaintenanceMarginTier, validateMaintenanceMarginTiers } from "./margin";
import type { MaintenanceMarginTier } from "./margin";

const tiers: MaintenanceMarginTier[] = [
  { notionalFloor: 0, notionalCap: 50_000, maintenanceMarginRate: 0.004, maintenanceAmount: 0, initialLeverage: 125 },
  { notionalFloor: 50_000, notionalCap: 250_000, maintenanceMarginRate: 0.005, maintenanceAmount: 50, initialLeverage: 100 },
  { notionalFloor: 250_000, notionalCap: 1_000_000, maintenanceMarginRate: 0.01, maintenanceAmount: 1_300, initialLeverage: 50 },
];

describe("tiered isolated margin model", () => {
  it("selects the correct notional tier, including exact boundaries", () => {
    expect(selectMaintenanceMarginTier(tiers, 49_999)).toBe(tiers[0]);
    expect(selectMaintenanceMarginTier(tiers, 50_000)).toBe(tiers[1]);
    expect(selectMaintenanceMarginTier(tiers, 250_000)).toBe(tiers[2]);
    expect(selectMaintenanceMarginTier(tiers, 1_000_001)).toBeNull();
  });

  it("validates contiguous tier schedules", () => {
    expect(() => validateMaintenanceMarginTiers(tiers)).not.toThrow();
    expect(() => validateMaintenanceMarginTiers([
      tiers[0]!, { ...tiers[1]!, notionalFloor: 51_000 },
    ])).toThrow("contiguous and ordered");
  });

  it("calculates long and short isolated liquidation estimates with cumulative maintenance amount", () => {
    const long = calculateTieredLiquidationPrice({ side: "long", entryPrice: 10_000, quantity: 1, leverage: 10, tiers });
    const short = calculateTieredLiquidationPrice({ side: "short", entryPrice: 10_000, quantity: 1, leverage: 10, tiers });
    expect(long?.price).toBeCloseTo((10_000 - 1_000) / (1 - 0.004), 6);
    expect(short?.price).toBeCloseTo((10_000 + 1_000) / (1 + 0.004), 6);
  });

  it("blocks a leverage above the selected bracket limit and an unsupported notional", () => {
    expect(calculateTieredLiquidationPrice({ side: "long", entryPrice: 10_000, quantity: 1, leverage: 126, tiers })).toBeNull();
    expect(calculateTieredLiquidationPrice({ side: "long", entryPrice: 2_000_000, quantity: 1, leverage: 10, tiers })).toBeNull();
  });
});
