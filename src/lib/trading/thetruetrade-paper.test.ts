import { describe, expect, it } from "vitest";
import { analyzeTheTrueTradeOrderBook } from "./orderbook-intelligence";
import {
  applyTheTrueTradePaperSnapshot, createTheTrueTradePaperState, PAPER_CONFIRMATION_SNAPSHOTS,
} from "./thetruetrade-paper";

const NOW = 1_800_000_000_000;
function intelligence(bidQty: number, askQty: number) {
  return analyzeTheTrueTradeOrderBook({
    tickerId: "BTCUSDT-PERP", timestamp: NOW,
    bids: [{ price: 99.9, amount: bidQty }, { price: 99.8, amount: bidQty }, { price: 99.7, amount: bidQty }],
    asks: [{ price: 100.1, amount: askQty }, { price: 100.2, amount: askQty }, { price: 100.3, amount: askQty }],
    spread: 0.2, spreadPct: 0.2,
  }, NOW);
}

describe("TheTrueTrade demo paper engine", () => {
  it("does nothing while stopped and ignores duplicate snapshots", () => {
    const stopped = createTheTrueTradePaperState();
    expect(applyTheTrueTradePaperSnapshot(stopped, intelligence(20, 1), NOW, NOW)).toBe(stopped);
    const running = { ...stopped, running: true, lastSnapshotAt: NOW };
    expect(applyTheTrueTradePaperSnapshot(running, intelligence(20, 1), NOW, NOW)).toBe(running);
  });

  it("opens a demo long only after three consecutive fresh buy-pressure snapshots", () => {
    let state = { ...createTheTrueTradePaperState(), running: true };
    for (let i = 1; i < PAPER_CONFIRMATION_SNAPSHOTS; i++) {
      state = applyTheTrueTradePaperSnapshot(state, intelligence(20, 1), NOW + i, NOW + i);
      expect(state.position).toBeNull();
    }
    state = applyTheTrueTradePaperSnapshot(state, intelligence(20, 1), NOW + 3, NOW + 3);
    expect(state.position?.side).toBe("long");
    expect(state.position?.qty).toBeGreaterThan(0);
    expect(state.balance).toBe(10_000);
  });

  it("closes on a stop loss using the executable-side estimate and accounts for fees", () => {
    let state = { ...createTheTrueTradePaperState(), running: true };
    for (let i = 1; i <= 3; i++) state = applyTheTrueTradePaperSnapshot(state, intelligence(20, 1), NOW + i, NOW + i);
    expect(state.position).not.toBeNull();
    const adverse = analyzeTheTrueTradeOrderBook({
      tickerId: "BTCUSDT-PERP", timestamp: NOW + 4,
      bids: [{ price: 99, amount: 20 }, { price: 98.9, amount: 20 }, { price: 98.8, amount: 20 }],
      asks: [{ price: 99.2, amount: 1 }, { price: 99.3, amount: 1 }, { price: 99.4, amount: 1 }],
      spread: 0.2, spreadPct: 0.2,
    }, NOW + 4);
    state = applyTheTrueTradePaperSnapshot(state, adverse, NOW + 4, NOW + 4);
    expect(state.position).toBeNull();
    expect(state.trades).toHaveLength(1);
    expect(state.trades[0]?.reason).toBe("stop_loss");
    expect(state.trades[0]?.fees).toBeGreaterThan(0);
  });

  it("blocks stale data and excessive spreads", () => {
    let state = { ...createTheTrueTradePaperState(), running: true };
    const stale = { ...intelligence(20, 1), quality: "stale" as const };
    state = applyTheTrueTradePaperSnapshot(state, stale, NOW, NOW + 31_000);
    expect(state.position).toBeNull();
    expect(state.consecutiveCount).toBe(0);
  });
});
