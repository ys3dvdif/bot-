import { evaluate } from "./strategy";
import type { Candle, Side, StrategyParams, Trade } from "./types";
import { calculatePositionSize } from "./sizing";
import { calculateTieredLiquidationPrice, validateMaintenanceMarginTiers, type MaintenanceMarginTier } from "./margin";

export type BacktestConfig = {
  initialCapital: number;
  positionPct: number; // % of equity per trade
  leverage: number;
  feePct: number; // per side, e.g. 0.04
  slippagePct: number; // per fill
  riskPct?: number; // account equity risk budget per trade; defaults to 1%
  tradeStartAt?: number; // do not open positions before this timestamp (for out-of-sample evaluation)
  fundingRatePct?: number; // assumed funding rate per 8-hour settlement, positive means longs pay
  maintenanceMarginPct?: number; // simplified maintenance margin assumption, not exchange tier data
  liquidationFeePct?: number; // extra liquidation fee per side; defaults to trading fee
  fundingEvents?: { fundingTime: number; fundingRate: number; markPrice: number }[];
  markPriceCandles?: Candle[]; // aligned historical mark OHLC for liquidation triggers
  maintenanceMarginTiers?: MaintenanceMarginTier[]; // current account bracket schedule; not historical bracket snapshots
};

export type BacktestResult = {
  equity: { t: number; equity: number; drawdown: number }[];
  trades: Trade[];
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  finalEquity: number;
  fundingPaid: number;
  liquidationCount: number;
  marginModel: "account-brackets-current" | "flat-maintenance-assumption";
  performance: {
    grossPnl: number;
    netPnl: number;
    feesPaid: number;
    averageWin: number;
    averageLoss: number;
    expectancy: number;
    bestTrade: number;
    worstTrade: number;
    averageHoldingMs: number;
  };
};

export function runBacktest(candles: Candle[], p: StrategyParams, cfg: BacktestConfig): BacktestResult {
  if (!Array.isArray(candles)) throw new TypeError("Candles must be an array");
  const riskPct = cfg.riskPct ?? 1;
  const configNumbers = [
    cfg.initialCapital,
    cfg.positionPct,
    cfg.leverage,
    cfg.feePct,
    cfg.slippagePct,
    riskPct,
    cfg.fundingRatePct ?? 0,
    cfg.maintenanceMarginPct ?? 0.5,
    cfg.liquidationFeePct ?? cfg.feePct,
  ];
  if (!configNumbers.every(Number.isFinite)) throw new RangeError("Backtest configuration must contain finite numbers");
  if (cfg.initialCapital <= 0) throw new RangeError("Initial capital must be positive");
  if (cfg.positionPct <= 0 || cfg.positionPct > 100) throw new RangeError("Position percentage must be greater than 0 and no more than 100");
  if (cfg.leverage < 1 || cfg.leverage > 100) throw new RangeError("Leverage must be between 1x and 100x");
  if (cfg.feePct < 0 || cfg.feePct >= 100) throw new RangeError("Fee percentage must be between 0 and 100");
  if (cfg.slippagePct < 0 || cfg.slippagePct >= 100) throw new RangeError("Slippage percentage must be between 0 and 100");
  if (riskPct <= 0 || riskPct > 100) throw new RangeError("Risk percentage must be greater than 0 and no more than 100");
  const fundingRatePct = cfg.fundingRatePct ?? 0;
  const maintenanceMarginPct = cfg.maintenanceMarginPct ?? 0.5;
  const liquidationFeePct = cfg.liquidationFeePct ?? cfg.feePct;
  if (Math.abs(fundingRatePct) > 5) throw new RangeError("Funding rate per 8 hours must be between -5% and 5%");
  if (maintenanceMarginPct < 0 || maintenanceMarginPct >= 100 / cfg.leverage) throw new RangeError("Maintenance margin must be below the initial margin implied by leverage");
  if (liquidationFeePct < 0 || liquidationFeePct >= 100) throw new RangeError("Liquidation fee percentage must be between 0 and 100");
  if (cfg.maintenanceMarginTiers) validateMaintenanceMarginTiers(cfg.maintenanceMarginTiers);
  if (cfg.markPriceCandles) {
    if (cfg.markPriceCandles.length !== candles.length || cfg.markPriceCandles.some((c, i) =>
      c.t !== candles[i]!.t ||
      ![c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) ||
      c.t < 0 || c.o <= 0 || c.h <= 0 || c.l <= 0 || c.c <= 0 ||
      c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c, c.h)
    )) {
      throw new RangeError("Mark-price candles must be valid and align one-to-one with trade candles");
    }
  }
  if (cfg.fundingEvents) {
    for (let i = 0; i < cfg.fundingEvents.length; i++) {
      const event = cfg.fundingEvents[i]!;
      if (![event.fundingTime, event.fundingRate, event.markPrice].every(Number.isFinite) || event.fundingTime < 0 || event.markPrice <= 0 || (i > 0 && event.fundingTime <= cfg.fundingEvents[i - 1]!.fundingTime)) {
        throw new RangeError("Funding events must be valid and strictly ordered");
      }
    }
  }
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]!;
    if (![candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite)) {
      throw new RangeError("Candles must contain finite OHLCV values");
    }
    if (candle.t < 0 || candle.o <= 0 || candle.h <= 0 || candle.l <= 0 || candle.c <= 0 || candle.v < 0) {
      throw new RangeError("Candles contain invalid price, timestamp, or volume values");
    }
    if (candle.h < Math.max(candle.o, candle.c, candle.l) || candle.l > Math.min(candle.o, candle.c, candle.h)) {
      throw new RangeError("Candle high/low values are inconsistent");
    }
    if (i > 0 && candle.t <= candles[i - 1]!.t) throw new RangeError("Candle timestamps must be strictly increasing");
  }
  const warmup = Math.max(p.emaSlow * p.htfMultiplier, p.srLookback, p.macdSlow + p.macdSignal) + 2;
  let equity = cfg.initialCapital;
  let peak = equity;
  let maxDd = 0;
  const curve: BacktestResult["equity"] = [];
  const trades: Trade[] = [];
  let pos: { side: Side; qty: number; entry: number; stop: number; tp: number; openedAt: number; fees: number; fundingPaid: number; nextFundingAt: number; liquidationPrice: number } | null = null;
  let totalFundingPaid = 0;
  let liquidationCount = 0;
  let fundingIndex = 0;
  const slip = cfg.slippagePct / 100;
  const fee = cfg.feePct / 100;

  for (let i = warmup; i < candles.length; i++) {
    const c = candles[i]!;
    if (pos) {
      // Prefer actual historical funding settlements and their associated mark prices.
      if (cfg.fundingEvents) {
        while (fundingIndex < cfg.fundingEvents.length && cfg.fundingEvents[fundingIndex]!.fundingTime <= c.t) {
          const event = cfg.fundingEvents[fundingIndex++]!;
          if (event.fundingTime > pos.openedAt) {
            const funding = event.markPrice * pos.qty * event.fundingRate * (pos.side === "long" ? 1 : -1);
            equity -= funding;
            pos.fundingPaid += funding;
            totalFundingPaid += funding;
          }
        }
      } else {
        // Explicit fallback for offline/manual simulations only.
        while (pos && pos.nextFundingAt <= c.t) {
          if (pos.nextFundingAt > pos.openedAt) {
            const funding = pos.entry * pos.qty * (fundingRatePct / 100) * (pos.side === "long" ? 1 : -1);
            equity -= funding;
            pos.fundingPaid += funding;
            totalFundingPaid += funding;
          }
          pos.nextFundingAt += 8 * 60 * 60 * 1000;
        }
      }
      const markCandle = cfg.markPriceCandles?.[i] ?? c;
      const liquidated = pos.side === "long" ? markCandle.l <= pos.liquidationPrice : markCandle.h >= pos.liquidationPrice;
      if (liquidated) {
        // Use mark-price OHLC when supplied. A gap through the threshold uses the worse mark open.
        const raw = pos.side === "long" ? Math.min(markCandle.o, pos.liquidationPrice) : Math.max(markCandle.o, pos.liquidationPrice);
        const exit = pos.side === "long" ? raw * (1 - slip) : raw * (1 + slip);
        const exitFee = exit * pos.qty * fee;
        const liquidationFee = exit * pos.qty * (liquidationFeePct / 100);
        const gross = (pos.side === "long" ? exit - pos.entry : pos.entry - exit) * pos.qty;
        const pnl = gross - pos.fees - exitFee - liquidationFee - pos.fundingPaid;
        equity += gross - exitFee - liquidationFee;
        trades.push({ id: `bt-${trades.length + 1}`, symbol: "", side: pos.side, qty: pos.qty, entry: pos.entry, exit, pnl, fees: pos.fees + exitFee + liquidationFee, fundingPaid: pos.fundingPaid, openedAt: pos.openedAt, closedAt: c.t, reason: "Liquidation (simplified OHLC proxy)" });
        liquidationCount++;
        pos = null;
      } else {
        const hitStop = pos.side === "long" ? c.l <= pos.stop : c.h >= pos.stop;
        const hitTp = pos.side === "long" ? c.h >= pos.tp : c.l <= pos.tp;
        if (hitStop || hitTp) {
          // Conservative: if both touched in one bar, assume the stop filled first.
          const raw = hitStop ? pos.stop : pos.tp;
          const exit = pos.side === "long" ? raw * (1 - slip) : raw * (1 + slip);
          const exitFee = exit * pos.qty * fee;
          const gross = (pos.side === "long" ? exit - pos.entry : pos.entry - exit) * pos.qty;
          const pnl = gross - pos.fees - exitFee - pos.fundingPaid;
          equity += gross - exitFee;
          trades.push({ id: `bt-${trades.length + 1}`, symbol: "", side: pos.side, qty: pos.qty, entry: pos.entry, exit, pnl, fees: pos.fees + exitFee, fundingPaid: pos.fundingPaid, openedAt: pos.openedAt, closedAt: c.t, reason: hitStop ? "Stop-loss" : "Take-profit" });
          pos = null;
        }
      }
    }
    if (!pos && c.t >= (cfg.tradeStartAt ?? Number.NEGATIVE_INFINITY)) {
      const sig = evaluate(candles.slice(Math.max(0, i - warmup * 2), i + 1), p);
      if (sig.side !== "none" && sig.stop != null && sig.takeProfit != null) {
        const entry = sig.side === "long" ? c.c * (1 + slip) : c.c * (1 - slip);
        const sizing = calculatePositionSize({
          equity,
          entryPrice: entry,
          stopPrice: sig.stop,
          side: sig.side,
          riskPct,
          maxPositionPct: cfg.positionPct,
          leverage: cfg.leverage,
          maxLeverage: cfg.leverage,
        });
        if (!sizing.allowed) continue;
        const qty = sizing.quantity;
        const notional = sizing.notional;
        const entryFee = notional * fee;
        const bracketLiquidation = cfg.maintenanceMarginTiers
          ? calculateTieredLiquidationPrice({ side: sig.side, entryPrice: entry, quantity: qty, leverage: cfg.leverage, tiers: cfg.maintenanceMarginTiers })
          : null;
        if (cfg.maintenanceMarginTiers && !bracketLiquidation) continue;
        equity -= entryFee;
        const maintenanceRate = maintenanceMarginPct / 100;
        const liquidationPrice = bracketLiquidation?.price ?? (sig.side === "long"
          ? entry * (1 - 1 / cfg.leverage) / (1 - maintenanceRate)
          : entry * (1 + 1 / cfg.leverage) / (1 + maintenanceRate));
        const nextFundingAt = (Math.floor(c.t / (8 * 60 * 60 * 1000)) + 1) * 8 * 60 * 60 * 1000;
        pos = { side: sig.side, qty, entry, stop: sig.stop, tp: sig.takeProfit, openedAt: c.t, fees: entryFee, fundingPaid: 0, nextFundingAt, liquidationPrice };
      }
    }
    const mark = pos ? equity + (pos.side === "long" ? c.c - pos.entry : pos.entry - c.c) * pos.qty : equity;
    peak = Math.max(peak, mark);
    const dd = peak > 0 ? ((peak - mark) / peak) * 100 : 0;
    maxDd = Math.max(maxDd, dd);
    curve.push({ t: c.t, equity: mark, drawdown: -dd });
  }

  // Close any remaining position at the final candle close, including exit slippage and fees.
  // This makes final equity and trade statistics reflect realized results, not an unclosed mark.
  if (pos && candles.length > 0) {
    const last = candles[candles.length - 1]!;
    const exit = pos.side === "long" ? last.c * (1 - slip) : last.c * (1 + slip);
    const exitFee = exit * pos.qty * fee;
    const gross = (pos.side === "long" ? exit - pos.entry : pos.entry - exit) * pos.qty;
    const pnl = gross - pos.fees - exitFee - pos.fundingPaid;
    equity += gross - exitFee;
    trades.push({
      id: `bt-${trades.length + 1}`,
      symbol: "",
      side: pos.side,
      qty: pos.qty,
      entry: pos.entry,
      exit,
      pnl,
      fees: pos.fees + exitFee,
      fundingPaid: pos.fundingPaid,
      openedAt: pos.openedAt,
      closedAt: last.t,
      reason: "End of test (forced close)",
    });

    const previousPeak = peak;
    peak = Math.max(peak, equity);
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    maxDd = Math.max(maxDd, dd);
    const lastPoint = curve[curve.length - 1];
    if (lastPoint) {
      curve[curve.length - 1] = { ...lastPoint, equity, drawdown: -dd };
    } else if (previousPeak > 0) {
      curve.push({ t: last.t, equity, drawdown: -dd });
    }
    pos = null;
  }

  const wins = trades.filter((t) => t.pnl > 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0));
  const finalEquity = curve[curve.length - 1]?.equity ?? equity;
  const netPnl = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  const feesPaid = trades.reduce((sum, trade) => sum + trade.fees, 0);
  const grossPnl = trades.reduce((sum, trade) => sum + trade.pnl + trade.fees + (trade.fundingPaid ?? 0), 0);
  const winningTrades = trades.filter((trade) => trade.pnl > 0);
  const losingTrades = trades.filter((trade) => trade.pnl < 0);
  const performance = {
    grossPnl,
    netPnl,
    feesPaid,
    averageWin: winningTrades.length ? winningTrades.reduce((sum, trade) => sum + trade.pnl, 0) / winningTrades.length : 0,
    averageLoss: losingTrades.length ? losingTrades.reduce((sum, trade) => sum + trade.pnl, 0) / losingTrades.length : 0,
    expectancy: trades.length ? netPnl / trades.length : 0,
    bestTrade: trades.length ? Math.max(...trades.map((trade) => trade.pnl)) : 0,
    worstTrade: trades.length ? Math.min(...trades.map((trade) => trade.pnl)) : 0,
    averageHoldingMs: trades.length ? trades.reduce((sum, trade) => sum + Math.max(0, trade.closedAt - trade.openedAt), 0) / trades.length : 0,
  };
  return {
    equity: curve,
    trades,
    finalEquity,
    totalReturnPct: ((finalEquity - cfg.initialCapital) / cfg.initialCapital) * 100,
    maxDrawdownPct: maxDd,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    fundingPaid: totalFundingPaid,
    liquidationCount,
    performance,
    marginModel: cfg.maintenanceMarginTiers ? "account-brackets-current" : "flat-maintenance-assumption",
  };
}
