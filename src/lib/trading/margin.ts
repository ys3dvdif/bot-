export type MaintenanceMarginTier = {
  notionalFloor: number;
  notionalCap: number;
  maintenanceMarginRate: number;
  maintenanceAmount: number;
  initialLeverage: number;
};

export function validateMaintenanceMarginTiers(tiers: MaintenanceMarginTier[]): void {
  if (!Array.isArray(tiers) || tiers.length === 0) throw new RangeError("Maintenance-margin tiers must not be empty");
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i]!;
    if (![tier.notionalFloor, tier.notionalCap, tier.maintenanceMarginRate, tier.maintenanceAmount, tier.initialLeverage].every(Number.isFinite)) {
      throw new RangeError("Maintenance-margin tier values must be finite");
    }
    if (tier.notionalFloor < 0 || tier.notionalCap <= tier.notionalFloor ||
      tier.maintenanceMarginRate < 0 || tier.maintenanceMarginRate >= 1 ||
      tier.maintenanceAmount < 0 || tier.initialLeverage < 1) {
      throw new RangeError("Maintenance-margin tier values are outside valid bounds");
    }
    if (i === 0 && tier.notionalFloor !== 0) throw new RangeError("Maintenance-margin tiers must start at zero notional");
    if (i > 0 && tier.notionalFloor !== tiers[i - 1]!.notionalCap) {
      throw new RangeError("Maintenance-margin tiers must be contiguous and ordered");
    }
  }
}

export function selectMaintenanceMarginTier(
  tiers: MaintenanceMarginTier[],
  notional: number,
): MaintenanceMarginTier | null {
  if (!Number.isFinite(notional) || notional < 0) return null;
  return tiers.find((tier, index) =>
    notional >= tier.notionalFloor &&
    (notional < tier.notionalCap || (index === tiers.length - 1 && notional <= tier.notionalCap)),
  ) ?? null;
}

/**
 * Estimates isolated liquidation price using the selected bracket's MMR and
 * cumulative maintenance amount. Bracket selection is iterated against the
 * estimated liquidation notional to avoid assuming the entry tier blindly.
 */
export function calculateTieredLiquidationPrice(input: {
  side: "long" | "short";
  entryPrice: number;
  quantity: number;
  leverage: number;
  tiers: MaintenanceMarginTier[];
}): { price: number; tier: MaintenanceMarginTier } | null {
  const { side, entryPrice, quantity, leverage, tiers } = input;
  if (![entryPrice, quantity, leverage].every(Number.isFinite) || entryPrice <= 0 || quantity <= 0 || leverage < 1) return null;
  validateMaintenanceMarginTiers(tiers);
  let tier = selectMaintenanceMarginTier(tiers, entryPrice * quantity);
  if (!tier || leverage > tier.initialLeverage) return null;
  for (let attempt = 0; attempt < tiers.length + 1; attempt++) {
    if (tier.maintenanceMarginRate >= 1 / leverage) return null;
    const initialMargin = entryPrice * quantity / leverage;
    const numerator = side === "long"
      ? entryPrice * quantity - initialMargin - tier.maintenanceAmount
      : entryPrice * quantity + initialMargin + tier.maintenanceAmount;
    const denominator = quantity * (side === "long"
      ? 1 - tier.maintenanceMarginRate
      : 1 + tier.maintenanceMarginRate);
    const price = numerator / denominator;
    if (!Number.isFinite(price) || price <= 0) return null;
    const nextTier = selectMaintenanceMarginTier(tiers, price * quantity);
    if (!nextTier || leverage > nextTier.initialLeverage) return null;
    if (nextTier === tier) return { price, tier };
    tier = nextTier;
  }
  return null;
}
