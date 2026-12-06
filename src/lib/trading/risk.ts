import type { OrderRequest, Position, RiskSettings, TradingMode } from "./types";

export type RiskContext = {
  mode: TradingMode;
  liveConfigured: boolean;
  equity: number;
  dayStartEquity: number;
  openPositions: Position[];
  lastTradeAt: number | null;
  now: number;
};

export type RiskCheck = { allowed: boolean; violations: string[] };

/** Paper execution fee assumption: 0.04% on entry and 0.04% on stop exit. */
export const PAPER_TAKER_FEE_RATE = 0.0004;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Deterministic pre-trade checks. Invalid or incomplete inputs always fail closed. */
export function checkOrder(o: OrderRequest, s: RiskSettings, ctx: RiskContext): RiskCheck {
  const v: string[] = [];
  const add = (message: string) => {
    if (!v.includes(message)) v.push(message);
  };

  if (!o || typeof o !== "object") {
    return { allowed: false, violations: ["Order data is invalid"] };
  }
  if (!s || typeof s !== "object" || !ctx || typeof ctx !== "object") {
    return { allowed: false, violations: ["Risk settings or trading context are invalid"] };
  }

  if (typeof s.killSwitch !== "boolean") add("Emergency kill switch setting is invalid");
  else if (s.killSwitch) add("Emergency kill switch is active");

  if (ctx.mode !== "paper" && ctx.mode !== "live") add("Trading mode is invalid");
  if (ctx.mode === "live") add("Live order execution is not implemented; paper mode only");
  if (typeof ctx.liveConfigured !== "boolean") add("Live trading configuration status is invalid");
  if (typeof s.requireConfirmation !== "boolean") add("Order confirmation setting is invalid");
  else if (s.requireConfirmation && o.confirmed !== true) add("Order requires explicit confirmation");

  if (typeof o.symbol !== "string" || !o.symbol.trim()) add("A valid trading symbol is required");
  if (o.side !== "long" && o.side !== "short") add("Order side is invalid");

  if (!isFiniteNumber(o.qty) || o.qty <= 0) add("Quantity must be a finite positive number");
  if (!isFiniteNumber(o.price) || o.price <= 0) add("Price must be a finite positive number");
  if (!isFiniteNumber(o.leverage) || o.leverage < 1) add("Leverage must be a finite number of at least 1x");

  const numericSettings: [number, string][] = [
    [s.stopLossPct, "Stop-loss percentage"],
    [s.takeProfitPct, "Take-profit percentage"],
    [s.maxPositionPct, "Maximum position percentage"],
    [s.maxRiskPerTradePct, "Maximum risk per trade"],
    [s.maxDailyLossPct, "Maximum daily loss percentage"],
    [s.maxLeverage, "Maximum leverage"],
    [s.cooldownMinutes, "Cooldown minutes"],
    [s.maxOpenPositions, "Maximum open positions"],
  ];
  for (const [value, label] of numericSettings) {
    if (!isFiniteNumber(value)) add(`${label} must be a finite number`);
  }
  if (isFiniteNumber(s.stopLossPct) && (s.stopLossPct <= 0 || s.stopLossPct >= 100)) add("Stop-loss percentage must be greater than 0 and below 100");
  if (isFiniteNumber(s.takeProfitPct) && (s.takeProfitPct <= 0 || s.takeProfitPct >= 100)) add("Take-profit percentage must be greater than 0 and below 100");
  if (isFiniteNumber(s.maxPositionPct) && (s.maxPositionPct <= 0 || s.maxPositionPct > 100)) add("Maximum position percentage must be greater than 0 and no more than 100");
  if (isFiniteNumber(s.maxRiskPerTradePct) && (s.maxRiskPerTradePct <= 0 || s.maxRiskPerTradePct > 100)) add("Maximum risk per trade must be greater than 0 and no more than 100");
  if (isFiniteNumber(s.maxDailyLossPct) && (s.maxDailyLossPct <= 0 || s.maxDailyLossPct > 100)) add("Maximum daily loss percentage must be greater than 0 and no more than 100");
  if (isFiniteNumber(s.maxLeverage) && s.maxLeverage < 1) add("Maximum leverage must be at least 1x");
  if (isFiniteNumber(s.cooldownMinutes) && s.cooldownMinutes < 0) add("Cooldown minutes cannot be negative");
  if (isFiniteNumber(s.maxOpenPositions) && (!Number.isInteger(s.maxOpenPositions) || s.maxOpenPositions < 1)) add("Maximum open positions must be a positive integer");

  if (isFiniteNumber(o.leverage) && isFiniteNumber(s.maxLeverage) && o.leverage > s.maxLeverage) {
    add(`Leverage ${o.leverage}x exceeds limit ${s.maxLeverage}x`);
  }

  if (!isFiniteNumber(ctx.equity) || ctx.equity <= 0) add("Account equity must be a finite positive number");
  if (!isFiniteNumber(ctx.dayStartEquity) || ctx.dayStartEquity <= 0) add("Day-start equity must be a finite positive number");
  if (!isFiniteNumber(ctx.now) || ctx.now < 0) add("Current timestamp is invalid");
  if (ctx.lastTradeAt !== null && (!isFiniteNumber(ctx.lastTradeAt) || ctx.lastTradeAt < 0)) add("Last trade timestamp is invalid");
  if (!Array.isArray(ctx.openPositions)) add("Open positions data is invalid");

  if (o.stopLoss == null) {
    add("A stop-loss is required");
  } else if (!isFiniteNumber(o.stopLoss) || o.stopLoss <= 0) {
    add("Stop-loss must be a finite positive price");
  } else if (isFiniteNumber(o.price) && o.price > 0 && (o.side === "long" || o.side === "short")) {
    if ((o.side === "long" && o.stopLoss >= o.price) || (o.side === "short" && o.stopLoss <= o.price)) {
      add("Stop-loss is on the wrong side of entry");
    }
  }

  if (o.takeProfit != null) {
    if (!isFiniteNumber(o.takeProfit) || o.takeProfit <= 0) {
      add("Take-profit must be a finite positive price");
    } else if (isFiniteNumber(o.price) && o.price > 0 && (o.side === "long" || o.side === "short")) {
      if ((o.side === "long" && o.takeProfit <= o.price) || (o.side === "short" && o.takeProfit >= o.price)) {
        add("Take-profit is on the wrong side of entry");
      }
    }
  }

  if (
    isFiniteNumber(o.qty) && o.qty > 0 &&
    isFiniteNumber(o.price) && o.price > 0 &&
    isFiniteNumber(ctx.equity) && ctx.equity > 0 &&
    isFiniteNumber(s.maxPositionPct) && s.maxPositionPct > 0
  ) {
    const notional = o.qty * o.price;
    const maxNotional = (ctx.equity * s.maxPositionPct) / 100;
    if (!Number.isFinite(notional) || !Number.isFinite(maxNotional)) {
      add("Position value calculation is invalid");
    } else if (notional > maxNotional + 1e-9) {
      add(`Position size ${notional.toFixed(2)} exceeds max ${maxNotional.toFixed(2)} (${s.maxPositionPct}% of equity)`);
    }
  }

  if (
    isFiniteNumber(o.qty) && o.qty > 0 &&
    isFiniteNumber(o.price) && o.price > 0 &&
    isFiniteNumber(o.stopLoss) && o.stopLoss > 0 &&
    isFiniteNumber(ctx.equity) && ctx.equity > 0 &&
    isFiniteNumber(s.maxRiskPerTradePct) && s.maxRiskPerTradePct > 0
  ) {
    const plannedRisk = o.qty * (Math.abs(o.price - o.stopLoss) + (o.price + o.stopLoss) * PAPER_TAKER_FEE_RATE);
    const maxRisk = (ctx.equity * s.maxRiskPerTradePct) / 100;
    if (!Number.isFinite(plannedRisk) || !Number.isFinite(maxRisk)) {
      add("Planned trade risk calculation is invalid");
    } else if (plannedRisk > maxRisk + 1e-9) {
      add(`Planned stop risk including estimated round-trip fees ${plannedRisk.toFixed(2)} exceeds max ${maxRisk.toFixed(2)} (${s.maxRiskPerTradePct}% of equity)`);
    }
  }

  if (
    isFiniteNumber(ctx.equity) && ctx.equity > 0 &&
    isFiniteNumber(ctx.dayStartEquity) && ctx.dayStartEquity > 0 &&
    isFiniteNumber(s.maxDailyLossPct) && s.maxDailyLossPct > 0
  ) {
    const dailyLossPct = ((ctx.dayStartEquity - ctx.equity) / ctx.dayStartEquity) * 100;
    if (!Number.isFinite(dailyLossPct)) add("Daily loss calculation is invalid");
    else if (dailyLossPct >= s.maxDailyLossPct) {
      add(`Daily loss ${dailyLossPct.toFixed(2)}% reached limit ${s.maxDailyLossPct}%`);
    }
  }

  if (Array.isArray(ctx.openPositions) && isFiniteNumber(s.maxOpenPositions) && s.maxOpenPositions > 0) {
    if (ctx.openPositions.length >= s.maxOpenPositions) add(`Max open positions (${s.maxOpenPositions}) reached`);
  }

  if (
    ctx.lastTradeAt !== null &&
    isFiniteNumber(ctx.lastTradeAt) && ctx.lastTradeAt >= 0 &&
    isFiniteNumber(ctx.now) && ctx.now >= 0 &&
    isFiniteNumber(s.cooldownMinutes) && s.cooldownMinutes >= 0
  ) {
    const elapsed = ctx.now - ctx.lastTradeAt;
    const cooldownMs = s.cooldownMinutes * 60_000;
    if (!Number.isFinite(cooldownMs) || !Number.isFinite(elapsed)) {
      add("Cooldown calculation is invalid");
    } else if (elapsed < cooldownMs) {
      const left = Math.ceil((cooldownMs - elapsed) / 60_000);
      add(`Cooldown active (${left} min left)`);
    }
  }

  return { allowed: v.length === 0, violations: v };
}

export function defaultStops(side: "long" | "short", price: number, s: RiskSettings) {
  if (!isFiniteNumber(price) || price <= 0) throw new RangeError("Price must be a finite positive number");
  if (!isFiniteNumber(s.stopLossPct) || s.stopLossPct <= 0 || s.stopLossPct >= 100) {
    throw new RangeError("Stop-loss percentage must be greater than 0 and below 100");
  }
  if (!isFiniteNumber(s.takeProfitPct) || s.takeProfitPct <= 0 || s.takeProfitPct >= 100) {
    throw new RangeError("Take-profit percentage must be greater than 0 and below 100");
  }
  return side === "long"
    ? { stopLoss: price * (1 - s.stopLossPct / 100), takeProfit: price * (1 + s.takeProfitPct / 100) }
    : { stopLoss: price * (1 + s.stopLossPct / 100), takeProfit: price * (1 - s.takeProfitPct / 100) };
}
