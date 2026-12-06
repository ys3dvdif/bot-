import type { OrderBookIntelligence } from "./orderbook-intelligence";

export type PaperSide = "long" | "short";
export type PaperPosition = {
  id: string;
  side: PaperSide;
  qty: number;
  entryPrice: number;
  openedAt: number;
  stopLoss: number;
  takeProfit: number;
};
export type PaperClosedTrade = {
  id: string;
  side: PaperSide;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: number;
  closedAt: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  reason: "take_profit" | "stop_loss" | "pressure_reversal" | "manual";
};
export type TheTrueTradePaperState = {
  running: boolean;
  symbol: string;
  balance: number;
  position: PaperPosition | null;
  trades: PaperClosedTrade[];
  consecutivePressure: "buy_pressure" | "sell_pressure" | null;
  consecutiveCount: number;
  lastSnapshotAt: number | null;
  lastMessage: string;
};
export const PAPER_START_BALANCE = 10_000;
export const PAPER_NOTIONAL_USDT = 100;
export const PAPER_FEE_RATE = 0.0005;
export const PAPER_STOP_PCT = 0.004;
export const PAPER_TAKE_PROFIT_PCT = 0.006;
export const PAPER_MAX_SPREAD_BPS = 15;
export const PAPER_CONFIRMATION_SNAPSHOTS = 3;

export function createTheTrueTradePaperState(symbol = "BTC/USDT"): TheTrueTradePaperState {
  return {
    running: false, symbol, balance: PAPER_START_BALANCE, position: null, trades: [],
    consecutivePressure: null, consecutiveCount: 0, lastSnapshotAt: null,
    lastMessage: "Demo mode ready. Waiting for a fresh TheTrueTrade order book.",
  };
}

export function paperUnrealizedPnl(position: PaperPosition, intelligence: OrderBookIntelligence): number | null {
  if (intelligence.quality !== "fresh" || intelligence.midPrice == null) return null;
  const exit = position.side === "long"
    ? intelligence.midPrice * (1 - (intelligence.spreadBps ?? 0) / 20_000)
    : intelligence.midPrice * (1 + (intelligence.spreadBps ?? 0) / 20_000);
  const gross = (position.side === "long" ? exit - position.entryPrice : position.entryPrice - exit) * position.qty;
  return gross - (position.entryPrice * position.qty + exit * position.qty) * PAPER_FEE_RATE;
}

/** Deterministic demo-only state transition. It never creates exchange orders. */
export function applyTheTrueTradePaperSnapshot(
  state: TheTrueTradePaperState,
  intelligence: OrderBookIntelligence,
  snapshotAt: number,
  now = Date.now(),
): TheTrueTradePaperState {
  if (!state.running) return state;
  if (!Number.isSafeInteger(snapshotAt) || snapshotAt <= 0 || snapshotAt <= (state.lastSnapshotAt ?? 0)) return state;
  if (!Number.isFinite(now) || snapshotAt > now + 2_000 || now - snapshotAt > 30_000) {
    return { ...state, lastSnapshotAt: snapshotAt, consecutivePressure: null, consecutiveCount: 0, lastMessage: "Blocked: stale or future order-book snapshot." };
  }
  if (intelligence.quality !== "fresh" || intelligence.midPrice == null || intelligence.spreadBps == null ||
      intelligence.depthLevels < 3 || intelligence.spreadBps > PAPER_MAX_SPREAD_BPS) {
    return { ...state, lastSnapshotAt: snapshotAt, consecutivePressure: null, consecutiveCount: 0,
      lastMessage: intelligence.quality !== "fresh" ? "Blocked: order-book snapshot is not fresh and valid." : "Blocked: insufficient depth or spread exceeds 15 bps." };
  }

  const bestBid = intelligence.midPrice * (1 - intelligence.spreadBps / 20_000);
  const bestAsk = intelligence.midPrice * (1 + intelligence.spreadBps / 20_000);
  let next: TheTrueTradePaperState = { ...state, lastSnapshotAt: snapshotAt };

  if (next.position) {
    const position = next.position;
    const exitPrice = position.side === "long" ? bestBid : bestAsk;
    const grossPnl = (position.side === "long" ? exitPrice - position.entryPrice : position.entryPrice - exitPrice) * position.qty;
    const fees = (position.entryPrice * position.qty + exitPrice * position.qty) * PAPER_FEE_RATE;
    const netPnl = grossPnl - fees;
    const hitStop = position.side === "long" ? exitPrice <= position.stopLoss : exitPrice >= position.stopLoss;
    const hitTarget = position.side === "long" ? exitPrice >= position.takeProfit : exitPrice <= position.takeProfit;
    const reversed = position.side === "long" ? intelligence.pressure === "sell_pressure" : intelligence.pressure === "buy_pressure";
    const reason = hitStop ? "stop_loss" : hitTarget ? "take_profit" : reversed ? "pressure_reversal" : null;
    if (reason) {
      const trade: PaperClosedTrade = {
        id: position.id, side: position.side, qty: position.qty, entryPrice: position.entryPrice,
        exitPrice, openedAt: position.openedAt, closedAt: now, grossPnl, fees, netPnl, reason,
      };
      next = { ...next, balance: next.balance + netPnl, position: null, trades: [trade, ...next.trades].slice(0, 200),
        lastMessage: `Demo ${reason.replaceAll("_", " ")}: net P&L ${netPnl.toFixed(4)} USDT.`,
        consecutivePressure: null, consecutiveCount: 0 };
    }
    return next;
  }

  const pressure = intelligence.pressure === "buy_pressure" || intelligence.pressure === "sell_pressure"
    ? intelligence.pressure : null;
  if (!pressure) {
    return { ...next, consecutivePressure: null, consecutiveCount: 0, lastMessage: "No entry: order-book pressure is balanced." };
  }
  const count = next.consecutivePressure === pressure ? next.consecutiveCount + 1 : 1;
  next = { ...next, consecutivePressure: pressure, consecutiveCount: count };
  if (count < PAPER_CONFIRMATION_SNAPSHOTS) {
    return { ...next, lastMessage: `Waiting for confirmation: ${count}/${PAPER_CONFIRMATION_SNAPSHOTS} consecutive snapshots.` };
  }

  const side: PaperSide = pressure === "buy_pressure" ? "long" : "short";
  const entryPrice = side === "long" ? bestAsk : bestBid;
  const qty = PAPER_NOTIONAL_USDT / entryPrice;
  if (!Number.isFinite(qty) || qty <= 0 || PAPER_NOTIONAL_USDT > next.balance) {
    return { ...next, consecutivePressure: null, consecutiveCount: 0, lastMessage: "Entry blocked: invalid size or insufficient demo balance." };
  }
  const position: PaperPosition = {
    id: `ttt-demo-${snapshotAt}`, side, qty, entryPrice, openedAt: now,
    stopLoss: entryPrice * (side === "long" ? 1 - PAPER_STOP_PCT : 1 + PAPER_STOP_PCT),
    takeProfit: entryPrice * (side === "long" ? 1 + PAPER_TAKE_PROFIT_PCT : 1 - PAPER_TAKE_PROFIT_PCT),
  };
  return { ...next, position, consecutivePressure: null, consecutiveCount: 0,
    lastMessage: `Demo ${side.toUpperCase()} opened at ${entryPrice.toPrecision(8)} using TheTrueTrade order-book quote.` };
}

export function closeTheTrueTradePaperPosition(
  state: TheTrueTradePaperState,
  intelligence: OrderBookIntelligence,
  now = Date.now(),
): TheTrueTradePaperState {
  const position = state.position;
  if (!position || intelligence.quality !== "fresh" || intelligence.midPrice == null || intelligence.spreadBps == null) {
    return { ...state, lastMessage: "Manual close blocked: a fresh valid order-book quote is required." };
  }
  const exitPrice = position.side === "long"
    ? intelligence.midPrice * (1 - intelligence.spreadBps / 20_000)
    : intelligence.midPrice * (1 + intelligence.spreadBps / 20_000);
  const grossPnl = (position.side === "long" ? exitPrice - position.entryPrice : position.entryPrice - exitPrice) * position.qty;
  const fees = (position.entryPrice * position.qty + exitPrice * position.qty) * PAPER_FEE_RATE;
  const netPnl = grossPnl - fees;
  const trade: PaperClosedTrade = {
    id: position.id, side: position.side, qty: position.qty, entryPrice: position.entryPrice,
    exitPrice, openedAt: position.openedAt, closedAt: now, grossPnl, fees, netPnl, reason: "manual",
  };
  return { ...state, balance: state.balance + netPnl, position: null,
    trades: [trade, ...state.trades].slice(0, 200), consecutivePressure: null, consecutiveCount: 0,
    lastMessage: `Demo position manually closed. Net P&L ${netPnl.toFixed(4)} USDT.` };
}
