import { evaluate } from "./strategy";
import type { Candle, Side, StrategyParams, Trade } from "./types";

export type BacktestConfig = {
  initialCapital: number;
  positionPct: number; // % of equity per trade
  leverage: number;
  feePct: number; // per side, e.g. 0.04
  slippagePct: number; // per fill
};

export type BacktestResult = {
  equity: { t: number; equity: number; drawdown: number }[];
  trades: Trade[];
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  finalEquity: number;
};

export function runBacktest(candles: Candle[], p: StrategyParams, cfg: BacktestConfig): BacktestResult {
  const warmup = Math.max(p.emaSlow * p.htfMultiplier, p.srLookback, p.macdSlow + p.macdSignal) + 2;
  let equity = cfg.initialCapital;
  let peak = equity;
  let maxDd = 0;
  const curve: BacktestResult["equity"] = [];
  const trades: Trade[] = [];
  let pos: { side: Side; qty: number; entry: number; stop: number; tp: number; openedAt: number; fees: number } | null = null;
  const slip = cfg.slippagePct / 100;
  const fee = cfg.feePct / 100;

  for (let i = warmup; i < candles.length; i++) {
    const c = candles[i]!;
    if (pos) {
      const hitStop = pos.side === "long" ? c.l <= pos.stop : c.h >= pos.stop;
      const hitTp = pos.side === "long" ? c.h >= pos.tp : c.l <= pos.tp;
      if (hitStop || hitTp) {
        // Conservative: if both touched in one bar, assume the stop filled first.
        const raw = hitStop ? pos.stop : pos.tp;
        const exit = pos.side === "long" ? raw * (1 - slip) : raw * (1 + slip);
        const exitFee = exit * pos.qty * fee;
        const gross = (pos.side === "long" ? exit - pos.entry : pos.entry - exit) * pos.qty;
        const pnl = gross - pos.fees - exitFee;
        equity += gross - exitFee;
        trades.push({ id: `bt-${trades.length + 1}`, symbol: "", side: pos.side, qty: pos.qty, entry: pos.entry, exit, pnl, fees: pos.fees + exitFee, openedAt: pos.openedAt, closedAt: c.t, reason: hitStop ? "Stop-loss" : "Take-profit" });
        pos = null;
      }
    }
    if (!pos) {
      const sig = evaluate(candles.slice(Math.max(0, i - warmup * 2), i + 1), p);
      if (sig.side !== "none" && sig.stop != null && sig.takeProfit != null) {
        const entry = sig.side === "long" ? c.c * (1 + slip) : c.c * (1 - slip);
        const notional = (equity * cfg.positionPct * cfg.leverage) / 100;
        const qty = notional / entry;
        const entryFee = notional * fee;
        equity -= entryFee;
        pos = { side: sig.side, qty, entry, stop: sig.stop, tp: sig.takeProfit, openedAt: c.t, fees: entryFee };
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
    const pnl = gross - pos.fees - exitFee;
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
  return {
    equity: curve,
    trades,
    finalEquity,
    totalReturnPct: ((finalEquity - cfg.initialCapital) / cfg.initialCapital) * 100,
    maxDrawdownPct: maxDd,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
  };
}
