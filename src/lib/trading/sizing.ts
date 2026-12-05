import { PAPER_TAKER_FEE_RATE } from "./risk";

export type PositionSizingInput = {
  equity: number;
  entryPrice: number;
  stopPrice: number;
  side: "long" | "short";
  riskPct: number;
  maxPositionPct: number;
  leverage: number;
  maxLeverage: number;
  qtyStep?: number;
  minQty?: number;
  feeRate?: number;
};

export type PositionSizingResult =
  | {
      allowed: true;
      quantity: number;
      notional: number;
      riskAmount: number;
      riskPct: number;
      estimatedMargin: number;
      cappedByPositionLimit: boolean;
    }
  | { allowed: false; quantity: 0; reason: string };

const reject = (reason: string): PositionSizingResult => ({
  allowed: false,
  quantity: 0,
  reason,
});

/**
 * Calculates a position from a fixed account-risk budget and a protective stop.
 * The notional cap is applied after risk sizing; quantity is always rounded down.
 * This is a sizing estimate, not an exchange order or a guarantee of maximum loss.
 */
export function calculatePositionSize(input: PositionSizingInput): PositionSizingResult {
  if (!input || typeof input !== "object") return reject("Sizing input is invalid");

  const {
    equity,
    entryPrice,
    stopPrice,
    side,
    riskPct,
    maxPositionPct,
    leverage,
    maxLeverage,
    qtyStep = 0,
    minQty = 0,
    feeRate = PAPER_TAKER_FEE_RATE,
  } = input;

  const requiredPositive: [number, string][] = [
    [equity, "Account equity"],
    [entryPrice, "Entry price"],
    [stopPrice, "Stop price"],
    [riskPct, "Risk percentage"],
    [maxPositionPct, "Maximum position percentage"],
    [leverage, "Leverage"],
    [maxLeverage, "Maximum leverage"],
  ];

  for (const [value, label] of requiredPositive) {
    if (!Number.isFinite(value) || value <= 0) {
      return reject(`${label} must be a finite positive number`);
    }
  }

  if (side !== "long" && side !== "short") return reject("Position side is invalid");
  if (riskPct > 100) return reject("Risk percentage cannot exceed 100");
  if (maxPositionPct > 100) return reject("Maximum position percentage cannot exceed 100");
  if (leverage < 1 || maxLeverage < 1 || leverage > maxLeverage) {
    return reject("Leverage is outside the permitted range");
  }
  if (!Number.isFinite(qtyStep) || qtyStep < 0) return reject("Quantity step is invalid");
  if (!Number.isFinite(minQty) || minQty < 0) return reject("Minimum quantity is invalid");
  if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate >= 1) return reject("Fee rate is invalid");

  if ((side === "long" && stopPrice >= entryPrice) || (side === "short" && stopPrice <= entryPrice)) {
    return reject("Stop price must be below entry for long and above entry for short");
  }

  const stopDistance = Math.abs(entryPrice - stopPrice);
  const riskBudget = equity * (riskPct / 100);
  const maxNotional = equity * (maxPositionPct / 100);
  const roundTripRiskPerUnit = stopDistance + (entryPrice + stopPrice) * feeRate;
  const riskBasedQty = riskBudget / roundTripRiskPerUnit;
  const maxNotionalQty = maxNotional / entryPrice;
  const uncappedQty = Math.min(riskBasedQty, maxNotionalQty);

  if (![stopDistance, riskBudget, maxNotional, riskBasedQty, maxNotionalQty, uncappedQty].every(Number.isFinite)) {
    return reject("Position sizing calculation overflowed");
  }

  const quantity = qtyStep > 0
    ? Math.floor((uncappedQty + Number.EPSILON) / qtyStep) * qtyStep
    : uncappedQty;

  if (!Number.isFinite(quantity) || quantity <= 0 || quantity < minQty) {
    return reject("Calculated quantity is below the minimum tradable quantity");
  }

  const notional = quantity * entryPrice;
  const riskAmount = quantity * roundTripRiskPerUnit;
  const actualRiskPct = (riskAmount / equity) * 100;
  const estimatedMargin = notional / leverage;

  if (![notional, riskAmount, actualRiskPct, estimatedMargin].every(Number.isFinite)) {
    return reject("Final position sizing values are invalid");
  }

  return {
    allowed: true,
    quantity,
    notional,
    riskAmount,
    riskPct: actualRiskPct,
    estimatedMargin,
    cappedByPositionLimit: uncappedQty > riskBasedQty ? false : maxNotionalQty < riskBasedQty,
  };
}
