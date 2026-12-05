import { evaluate } from "./strategy";
import type { Candle, Side, StrategyParams, Trade } from "./types";
import { calculatePositionSize } from "./sizing";

export type BacktestConfig = {
  initialCapital: number;
  positionPct: number; // % of equity per trade
  leverage: number;
  feePct: number; // per side, e.g. 0.04
  slippagePct: number; // per fill
  riskPct?: number; // account equity risk budget per trade; defaults to 1%
  tradeStartAt?: number; // do not open positions before this timestamp (for out-of-sample evaluation)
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
  if (!Array.isArray(candles)) throw new TypeError("Candles must be an array");
  const riskPct = cfg.riskPct ?? 1;
  const configNumbers = [
    cfg.initialCapital,
    cfg.positionPct,
    cfg.leverage,
    cfg.feePct,
    cfg.slippagePct,
    riskPct,
  ];
  if (!configNumbers.every(Number.isFinite)) throw new RangeError("Backtest configuration must contain finite numbers");
  if (cfg.initialCapital <= 0) throw new RangeError("Initial capital must be positive");
  if (cfg.positionPct <= 0 || cfg.positionPct > 100) throw new RangeError("Position percentage must be greater than 0 and no more than 100");
  if (cfg.leverage < 1 || cfg.leverage > 100) throw new RangeError("Leverage must be between 1x and 100x");
  if (cfg.feePct < 0 || cfg.feePct >= 100) throw new RangeError("Fee percentage must be between 0 and 100");
  if (cfg.slippagePct < 0 || cfg.slippagePct >= 100) throw new RangeError("Slippage percentage must be between 0 and 100");
  if (riskPct <= 0 || riskPct > 100) throw new RangeError("Risk percentage must be greater than 0 and no more than 100");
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
