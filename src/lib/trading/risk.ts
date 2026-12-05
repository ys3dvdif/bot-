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

/** Deterministic pre-trade checks. Every order (paper or live, AI-suggested or manual) must pass. */
export function checkOrder(o: OrderRequest, s: RiskSettings, ctx: RiskContext): RiskCheck {
  const v: string[] = [];
  if (s.killSwitch) v.push("Emergency kill switch is active");
  if (ctx.mode === "live" && !ctx.liveConfigured) v.push("Live trading is not configured");
  if (s.requireConfirmation && !o.confirmed) v.push("Order requires explicit confirmation");
  if (o.qty <= 0 || o.price <= 0) v.push("Quantity and price must be positive");
  if (o.leverage > s.maxLeverage) v.push(`Leverage ${o.leverage}x exceeds limit ${s.maxLeverage}x`);
  const notional = o.qty * o.price;
  const maxNotional = (ctx.equity * s.maxPositionPct) / 100;
  if (notional > maxNotional + 1e-9) v.push(`Position size $${notional.toFixed(2)} exceeds max $${maxNotional.toFixed(2)} (${s.maxPositionPct}% of equity)`);
  if (o.stopLoss == null) v.push("A stop-loss is required");
  else if ((o.side === "long" && o.stopLoss >= o.price) || (o.side === "short" && o.stopLoss <= o.price)) v.push("Stop-loss is on the wrong side of entry");
  const dailyLossPct = ctx.dayStartEquity > 0 ? ((ctx.dayStartEquity - ctx.equity) / ctx.dayStartEquity) * 100 : 0;
  if (dailyLossPct >= s.maxDailyLossPct) v.push(`Daily loss ${dailyLossPct.toFixed(2)}% reached limit ${s.maxDailyLossPct}%`);
  if (ctx.openPositions.length >= s.maxOpenPositions) v.push(`Max open positions (${s.maxOpenPositions}) reached`);
  if (ctx.lastTradeAt != null && ctx.now - ctx.lastTradeAt < s.cooldownMinutes * 60_000) {
    const left = Math.ceil((s.cooldownMinutes * 60_000 - (ctx.now - ctx.lastTradeAt)) / 60_000);
    v.push(`Cooldown active (${left} min left)`);
  }
  return { allowed: v.length === 0, violations: v };
}

export function defaultStops(side: "long" | "short", price: number, s: RiskSettings) {
  return side === "long"
    ? { stopLoss: price * (1 - s.stopLossPct / 100), takeProfit: price * (1 + s.takeProfitPct / 100) }
    : { stopLoss: price * (1 + s.stopLossPct / 100), takeProfit: price * (1 - s.takeProfitPct / 100) };
}