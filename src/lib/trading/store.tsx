import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { generateCandles, nextCandle, rng, SYMBOLS } from "./market";
import { getPaperBotStartBlockReason } from "./paper-data-guard";
import { checkOrder, defaultStops, PAPER_TAKER_FEE_RATE } from "./risk";
import { calculatePositionSize } from "./sizing";
import { rollDailyRiskBaseline } from "./daily-risk";
import { evaluate } from "./strategy";
import { deriveAdaptiveThreshold } from "./adaptive";
import { generateStrategyCandidates as buildStrategyCandidates } from "./candidate-generator";
import {
  addStrategyCandidate, completePaperTrial, createStrategyRegistry, observePaperTrial,
  parseStrategyRegistry, recordCandidateEvaluation, serializeStrategyRegistry, startPaperTrial,
  type StrategyRegistry, type TrialObservation, type TrialPolicy, updateActiveStrategy,
} from "./strategy-registry";
import type { CandidateEvaluation } from "./walk-forward";
import {
  DEFAULT_RISK,
  DEFAULT_STRATEGY,
  TIMEFRAME_MS,
  type Candle,
  type OrderRequest,
  type Position,
  type RiskSettings,
  type Side,
  type Signal,
  type StrategyParams,
  type Trade,
  type TradingMode,
} from "./types";

export type LogKind = "signal" | "decision" | "order_request" | "order_response" | "error" | "risk" | "system";
export type LogEntry = { id: number; t: number; kind: LogKind; message: string; data?: unknown };
export type OrderRecord = { id: string; t: number; symbol: string; side: Side; qty: number; price: number; status: "filled" | "rejected"; note: string };
export type Alert = { id: number; t: number; level: "info" | "warn" | "danger"; text: string };
export type Proposal = { id: number; symbol: string; signal: Signal; t: number };

const TF = "1h" as const;
const STEP = TIMEFRAME_MS[TF];
const ANCHOR = Date.UTC(2026, 0, 1);
const START_BALANCE = 10_000;

type State = {
  now: number;
  candles: Record<string, Candle[]>;
  balance: number; // realized cash
  dayStartEquity: number;
  dayKey: string;
  positions: Position[];
  trades: Trade[];
  orders: OrderRecord[];
  logs: LogEntry[];
  alerts: Alert[];
  proposals: Proposal[];
  lastTradeAt: number | null;
  botRunning: boolean;
  botSymbol: string;
  mode: TradingMode;
  liveConfigured: boolean;
  strategy: StrategyParams;
  strategyRegistry: StrategyRegistry;
  trialStartTradeCount: number;
  trialPeakEquity: number;
  risk: RiskSettings;
  equityHistory: { t: number; equity: number }[];
};

function initialCandles(anchor: number) {
  const out: Record<string, Candle[]> = {};
  for (const s of SYMBOLS) out[s.symbol] = generateCandles(s.symbol, TF, anchor - STEP * 299, anchor);
  return out;
}

function initState(): State {
  return {
    now: ANCHOR,
    candles: initialCandles(ANCHOR),
    balance: START_BALANCE,
    dayStartEquity: START_BALANCE,
    dayKey: new Date(ANCHOR).toISOString().slice(0, 10),
    positions: [],
    trades: [],
    orders: [],
    logs: [],
    alerts: [{ id: 1, t: ANCHOR, level: "info", text: "Paper trading mode active. No real funds are at risk." }],
    proposals: [],
    lastTradeAt: null,
    botRunning: false,
    botSymbol: "BTC/USDT",
    mode: "paper",
    liveConfigured: false,
    strategy: DEFAULT_STRATEGY,
    strategyRegistry: createStrategyRegistry(DEFAULT_STRATEGY, ANCHOR),
    trialStartTradeCount: 0,
    trialPeakEquity: START_BALANCE,
    risk: DEFAULT_RISK,
    equityHistory: [],
  };
}

export function lastPrice(s: State, symbol: string) {
  const c = s.candles[symbol];
  return c?.[c.length - 1]?.c ?? 0;
}
export function unrealized(p: Position, price: number) {
  return (p.side === "long" ? price - p.entry : p.entry - price) * p.qty;
}
export function equityOf(s: State) {
  return s.balance + s.positions.reduce((sum, p) => sum + unrealized(p, lastPrice(s, p.symbol)), 0);
}

let logSeq = 1;
function log(s: State, kind: LogKind, message: string, data?: unknown): State {
  const entry: LogEntry = data === undefined ? { id: logSeq++, t: s.now, kind, message } : { id: logSeq++, t: s.now, kind, message, data };
  return { ...s, logs: [entry, ...s.logs].slice(0, 1000) };
}
function alert(s: State, level: Alert["level"], text: string): State {
  return { ...s, alerts: [{ id: logSeq++, t: s.now, level, text }, ...s.alerts].slice(0, 50) };
}

const FEE = PAPER_TAKER_FEE_RATE;

function closePos(s: State, id: string, reason: string, at?: number): State {
  const p = s.positions.find((x) => x.id === id);
  if (!p) return s;
  const exit = at ?? lastPrice(s, p.symbol);
  const fees = exit * p.qty * FEE + p.entry * p.qty * FEE;
  const pnl = unrealized(p, exit) - fees;
  const trade: Trade = { id: p.id, symbol: p.symbol, side: p.side, qty: p.qty, entry: p.entry, exit, pnl, fees, openedAt: p.openedAt, closedAt: s.now, reason };
  let next: State = { ...s, positions: s.positions.filter((x) => x.id !== id), trades: [trade, ...s.trades], balance: s.balance + pnl };
  next = log(next, "order_response", `Closed ${p.side} ${p.symbol} @ ${exit.toFixed(4)} (${reason}) P&L ${pnl.toFixed(2)}`, trade);
  return monitorStrategyTrial(next);
}

const PAPER_TRIAL_POLICY: TrialPolicy = { minimumTrades: 8, maximumDrawdownPct: 12 };

function monitorStrategyTrial(s: State): State {
  if (!s.strategyRegistry.trialProfileId) return s;
  const closedTrades = Math.max(0, s.trades.length - s.trialStartTradeCount);
  if (closedTrades === 0) return s;
  const trialTrades = s.trades.slice(0, closedTrades);
  const expectancy = trialTrades.reduce((sum, trade) => sum + trade.pnl, 0) / closedTrades;
  const equity = equityOf(s);
  const peak = Math.max(s.trialPeakEquity, equity);
  const drawdownPct = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
  try {
    const result = observePaperTrial(s.strategyRegistry, {
      at: s.now, closedTrades, expectancy, drawdownPct,
    }, PAPER_TRIAL_POLICY);
    let next: State = { ...s, trialPeakEquity: peak, strategyRegistry: result.registry };
    if (result.changed) {
      const active = result.registry.profiles.find((profile) => profile.id === result.registry.activeProfileId);
      next = { ...next, strategy: active ? { ...active.params } : s.strategy,
        trialStartTradeCount: next.trades.length, trialPeakEquity: equityOf(next) };
      next = alert(next, "warn", result.reason);
      return log(next, "risk", result.reason, { closedTrades, expectancy, drawdownPct });
    }
    if (closedTrades >= PAPER_TRIAL_POLICY.minimumTrades && result.reason === "Trial remains within limits") {
      return log(next, "decision", `Paper trial check: ${closedTrades} closed trades, expectancy ${expectancy.toFixed(2)}, drawdown ${drawdownPct.toFixed(2)}%`);
    }
    return next;
  } catch (error) {
    return log(s, "error", error instanceof Error ? error.message : "Automatic paper trial monitoring failed");
  }
}

function place(s: State, req: OrderRequest, source: string): State {
  const safeSymbol = typeof req?.symbol === "string" && req.symbol.trim() ? req.symbol : "INVALID";
  const safeSide: Side = req?.side === "long" || req?.side === "short" ? req.side : "long";
  const safeQty = Number.isFinite(req?.qty) ? req.qty : 0;
  const safePrice = Number.isFinite(req?.price) ? req.price : 0;
  const safeLeverage = Number.isFinite(req?.leverage) ? req.leverage : 0;
  const summary = `${source}: ${req?.side === "long" || req?.side === "short" ? req.side.toUpperCase() : "INVALID"} ${safeQty.toFixed(6)} ${safeSymbol} @ ${safePrice.toFixed(4)} x${safeLeverage}`;
  let next = log(s, "order_request", summary, req);
  const check = checkOrder(req, next.risk, {
    mode: next.mode,
    liveConfigured: next.liveConfigured,
    equity: equityOf(next),
    dayStartEquity: next.dayStartEquity,
    openPositions: next.positions,
    lastTradeAt: next.lastTradeAt,
    now: next.now,
  });
  const id = `ord-${next.now}-${logSeq}`;
  if (!check.allowed) {
    next = log(next, "risk", `Rejected by risk engine: ${check.violations.join("; ")}`, check);
    next = alert(next, "warn", `Order rejected: ${check.violations[0]}`);
    return { ...next, orders: [{ id, t: next.now, symbol: safeSymbol, side: safeSide, qty: safeQty, price: safePrice, status: "rejected" as const, note: check.violations.join("; ") }, ...next.orders].slice(0, 200) };
  }
  const pos: Position = { id, symbol: req.symbol, side: req.side, qty: req.qty, entry: req.price, leverage: req.leverage, stopLoss: req.stopLoss, takeProfit: req.takeProfit, openedAt: next.now };
  next = { ...next, positions: [...next.positions, pos], lastTradeAt: next.now, orders: [{ id, t: next.now, symbol: req.symbol, side: req.side, qty: req.qty, price: req.price, status: "filled" as const, note: "Paper fill" }, ...next.orders].slice(0, 200) };
  return log(next, "order_response", `Paper fill ${id}`, { id, status: "filled", average: req.price });
}

function sizeFor(s: State, price: number, side: Side, stopPrice: number | null) {
  if (stopPrice == null) return 0;
  const result = calculatePositionSize({
    equity: equityOf(s),
    entryPrice: price,
    stopPrice,
    side,
    riskPct: s.risk.maxRiskPerTradePct,
    maxPositionPct: s.risk.maxPositionPct,
    leverage: 1,
    maxLeverage: s.risk.maxLeverage,
  });
  return result.allowed ? result.quantity : 0;
}

type Ctx = {
  state: State;
  equity: number;
  placeOrder: (req: Omit<OrderRequest, "confirmed">, confirmed: boolean) => void;
  closePosition: (id: string) => void;
  setRisk: (r: Partial<RiskSettings>) => void;
  setStrategy: (p: Partial<StrategyParams>) => void;
  setBot: (running: boolean, symbol?: string) => void;
  killSwitch: () => void;
  resetKill: () => void;
  acceptProposal: (id: number) => void;
  dismissProposal: (id: number) => void;
  setLiveConfigured: (v: boolean) => void;
  setMode: (m: TradingMode) => void;
  evaluateNow: (symbol: string) => Signal;
  registerStrategyCandidate: (id: string, params: StrategyParams) => void;
  generateStrategyCandidates: (previouslyRejectedSignatures?: readonly string[]) => void;
  recordStrategyEvaluation: (id: string, evaluation: CandidateEvaluation) => void;
  startStrategyTrial: (id: string) => void;
  completeStrategyTrial: (id: string) => void;
  observeStrategyTrial: (observation: TrialObservation, policy: TrialPolicy) => void;
};

const TradingContext = createContext<Ctx | null>(null);

export function TradingProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initState);
  const r = useRef(rng(7));
  const tickCount = useRef(0);

  // Re-anchor to the real clock and load saved settings in the browser only.
  useEffect(() => {
    const now = Date.now();
    r.current = rng(now & 0xffffffff);
    let strategy = DEFAULT_STRATEGY;
    let risk = DEFAULT_RISK;
    let strategyRegistry = createStrategyRegistry(strategy, now);
    try {
      const saved = JSON.parse(localStorage.getItem("yaqoobi-settings") ?? "null") as { strategy?: StrategyParams; risk?: RiskSettings } | null;
      if (saved?.strategy) strategy = { ...DEFAULT_STRATEGY, ...saved.strategy };
      if (saved?.risk) risk = { ...DEFAULT_RISK, ...saved.risk, killSwitch: saved.risk.killSwitch ?? false };
      const savedRegistry = parseStrategyRegistry(localStorage.getItem("yaqoobi-strategy-registry"));
      if (savedRegistry) {
        strategyRegistry = savedRegistry;
        const activeProfile = savedRegistry.profiles.find((profile) => profile.id === savedRegistry.activeProfileId);
        if (activeProfile) strategy = { ...activeProfile.params };
      }
    } catch {
      /* ignore */
    }
    setState((s) => log({ ...s, now, candles: initialCandles(now), dayStartEquity: START_BALANCE, dayKey: new Date(now).toISOString().slice(0, 10), strategy, strategyRegistry, risk, equityHistory: [{ t: now, equity: START_BALANCE }] }, "system", "Session started in PAPER mode"));
  }, []);

  useEffect(() => {
    localStorage.setItem("yaqoobi-settings", JSON.stringify({ strategy: state.strategy, risk: state.risk }));
    localStorage.setItem("yaqoobi-strategy-registry", serializeStrategyRegistry(state.strategyRegistry));
  }, [state.strategy, state.risk, state.strategyRegistry]);

  // Simulated live feed: every 1.5s update prices; every 8 ticks a new 1h candle closes.
  useEffect(() => {
    const id = setInterval(() => {
      tickCount.current += 1;
      const closeBar = tickCount.current % 8 === 0;
      setState((prev) => {
        let s: State = { ...prev, now: Date.now(), candles: { ...prev.candles } };
        for (const info of SYMBOLS) {
          const arr = s.candles[info.symbol];
          const last = arr?.[arr.length - 1];
          if (!arr || !last) continue;
          const tick = nextCandle(last, 0, info.vol * 0.25, r.current);
          const c = tick.c;
          const updated: Candle = { ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c), v: last.v + tick.v * 0.1 };
          let next = [...arr.slice(0, -1), updated];
          if (closeBar) next = [...next, { t: updated.t + STEP, o: c, h: c, l: c, c, v: 0 }].slice(-400);
          s.candles[info.symbol] = next;
        }
        // Track the peak equity throughout a paper trial, including unrealized drawdown.
        if (s.strategyRegistry.trialProfileId) s = { ...s, trialPeakEquity: Math.max(s.trialPeakEquity, equityOf(s)) };
        // Stop-loss / take-profit monitoring
        for (const p of s.positions) {
          const px = lastPrice(s, p.symbol);
          if (p.stopLoss != null && (p.side === "long" ? px <= p.stopLoss : px >= p.stopLoss)) {
            s = closePos(s, p.id, "Stop-loss", px);
            s = alert(s, "danger", `Stop-loss hit on ${p.symbol}`);
          } else if (p.takeProfit != null && (p.side === "long" ? px >= p.takeProfit : px <= p.takeProfit)) {
            s = closePos(s, p.id, "Take-profit", px);
            s = alert(s, "info", `Take-profit hit on ${p.symbol}`);
          }
        }
        const eq = equityOf(s);
        // Reset the daily-loss baseline on UTC day rollover before evaluating the breaker.
        const dailyBaseline = rollDailyRiskBaseline(
          { dayKey: s.dayKey, dayStartEquity: s.dayStartEquity },
          s.now,
          eq,
        );
        s = { ...s, ...dailyBaseline };
        // Daily loss breaker
        const lossPct = ((s.dayStartEquity - eq) / s.dayStartEquity) * 100;
        if (s.botRunning && lossPct >= s.risk.maxDailyLossPct) {
          s = log({ ...s, botRunning: false }, "risk", `Max daily loss ${lossPct.toFixed(2)}% reached — bot stopped`);
          s = alert(s, "danger", "Max daily loss reached. Bot stopped.");
        }
        if (closeBar) {
          s = { ...s, equityHistory: [...s.equityHistory, { t: s.now, equity: eq }].slice(-300) };
          if (s.botRunning && !s.risk.killSwitch) {
            const candles = (s.candles[s.botSymbol] ?? []).slice(0, -1);
            const adaptive = deriveAdaptiveThreshold(s.strategy.minScore, s.trades);
            if (adaptive.minScore > s.strategy.minScore) {
              s = log(s, "decision", `Adaptive protection: minimum signal score raised from ${s.strategy.minScore} to ${adaptive.minScore} after ${adaptive.sampleSize} closed trades (${adaptive.state}; win rate ${adaptive.winRatePct?.toFixed(1)}%; expectancy ${adaptive.expectancy?.toFixed(2)})`, adaptive);
            }
            const sig = evaluate(candles, { ...s.strategy, minScore: adaptive.minScore });
            s = log(s, "signal", `${s.botSymbol} ${sig.side.toUpperCase()} score ${sig.score} (adaptive threshold ${adaptive.minScore})`, { ...sig, adaptive });
            if (sig.side !== "none") {
              const already = s.positions.some((p) => p.symbol === s.botSymbol);
              if (already) s = log(s, "decision", "Skip: position already open on symbol");
              else if (s.risk.requireConfirmation) {
                s = log({ ...s, proposals: [{ id: logSeq++, symbol: s.botSymbol, signal: sig, t: s.now }, ...s.proposals].slice(0, 10) }, "decision", "Signal queued for user confirmation");
                s = alert(s, "info", `New ${sig.side} setup on ${s.botSymbol} awaiting confirmation`);
              } else {
                s = log(s, "decision", "Auto-execute (confirmation disabled) — sending to risk engine");
                s = place(s, { symbol: s.botSymbol, side: sig.side, qty: sizeFor(s, sig.price, sig.side, sig.stop), price: sig.price, leverage: 1, stopLoss: sig.stop, takeProfit: sig.takeProfit, confirmed: true }, "Bot");
              }
            } else s = log(s, "decision", "No trade: score below threshold or not confirmed");
          }
        }
        return s;
      });
    }, 1500);
    return () => clearInterval(id);
  }, []);

  const placeOrder = useCallback<Ctx["placeOrder"]>((req, confirmed) => setState((s) => place(s, { ...req, confirmed }, "Manual")), []);
  const closePosition = useCallback((id: string) => setState((s) => closePos(s, id, "Manual close")), []);
  const setRisk = useCallback((r: Partial<RiskSettings>) => setState((s) => log({ ...s, risk: { ...s.risk, ...r } }, "system", "Risk settings updated", r)), []);
  const setStrategy = useCallback((p: Partial<StrategyParams>) => setState((s) => {
    const strategy = { ...s.strategy, ...p };
    try {
      const strategyRegistry = updateActiveStrategy(s.strategyRegistry, strategy, s.now);
      return log({ ...s, strategy, strategyRegistry }, "system", strategyRegistry.lastDecision);
    } catch (error) { return log(s, "error", error instanceof Error ? error.message : "Strategy settings could not be saved"); }
  }), []);
  const setBot = useCallback(
    (running: boolean, symbol?: string) =>
      setState((s) => {
        if (running && s.risk.killSwitch) return alert(s, "warn", "Reset the kill switch before starting the bot.");
        if (running) {
          const blocked = getPaperBotStartBlockReason("synthetic");
          if (blocked) return alert(log(s, "risk", blocked), "warn", blocked);
        }
        return log({ ...s, botRunning: running, botSymbol: symbol ?? s.botSymbol }, "system", `Bot ${running ? "started" : "stopped"} on ${symbol ?? s.botSymbol}`);
      }),
    [],
  );
  const killSwitch = useCallback(
    () =>
      setState((s) => {
        let n: State = { ...s, botRunning: false, proposals: [], risk: { ...s.risk, killSwitch: true } };
        for (const p of s.positions) n = closePos(n, p.id, "Kill switch");
        n = log(n, "risk", "EMERGENCY KILL SWITCH: bot halted, all positions closed, new orders blocked");
        return alert(n, "danger", "Kill switch activated. All positions closed.");
      }),
    [],
  );
  const resetKill = useCallback(() => setState((s) => log({ ...s, risk: { ...s.risk, killSwitch: false } }, "risk", "Kill switch reset by user")), []);
  const acceptProposal = useCallback(
    (id: number) =>
      setState((s) => {
        const pr = s.proposals.find((p) => p.id === id);
        if (!pr || pr.signal.side === "none") return s;
        const price = lastPrice(s, pr.symbol);
        const n = { ...s, proposals: s.proposals.filter((p) => p.id !== id) };
        return place(n, { symbol: pr.symbol, side: pr.signal.side, qty: sizeFor(n, price, pr.signal.side, pr.signal.stop), price, leverage: 1, stopLoss: pr.signal.stop, takeProfit: pr.signal.takeProfit, confirmed: true }, "Confirmed signal");
      }),
    [],
  );
  const dismissProposal = useCallback((id: number) => setState((s) => log({ ...s, proposals: s.proposals.filter((p) => p.id !== id) }, "decision", "Signal dismissed by user")), []);
  const setLiveConfigured = useCallback((v: boolean) => setState((s) => {
    if (v) return alert(log(s, "risk", "Live configuration cannot be enabled: no authenticated TheTrueTrade execution adapter is installed"), "warn", "Live trading is unavailable. Paper mode only.");
    return s.liveConfigured ? { ...s, liveConfigured: false } : s;
  }), []);
  const setMode = useCallback(
    (m: TradingMode) =>
      setState((s) => {
        if (m === "live") return alert(log(s, "risk", "Live mode refused: TheTrueTrade authenticated execution is not implemented"), "warn", "Live trading is unavailable. Paper mode only.");
        return log({ ...s, mode: m }, "system", `Mode set to ${m.toUpperCase()}`);
      }),
    [],
  );
  const registerStrategyCandidate = useCallback((id: string, params: StrategyParams) => setState((s) => {
    try { return log({ ...s, strategyRegistry: addStrategyCandidate(s.strategyRegistry, id, params, s.now) }, "system", `Strategy candidate ${id} registered`); }
    catch (error) { return log(s, "error", error instanceof Error ? error.message : "Candidate registration failed"); }
  }), []);
  const generateStrategyCandidates = useCallback((previouslyRejectedSignatures: readonly string[] = []) => setState((s) => {
    try {
      const generated = buildStrategyCandidates(s.strategyRegistry, { previouslyRejectedSignatures });
      if (generated.candidates.length === 0) {
        return log(s, "decision", `Candidate cycle finished: no new profiles; ${generated.skippedDuplicates} duplicates, ${generated.skippedPreviouslyRejected} repeatedly rejected and ${generated.skippedInvalid} invalid proposals skipped`);
      }
      let strategyRegistry = s.strategyRegistry;
      for (const candidate of generated.candidates) {
        strategyRegistry = addStrategyCandidate(strategyRegistry, candidate.id, candidate.params, s.now);
      }
      return log({ ...s, strategyRegistry }, "system",
        `Generated ${generated.candidates.length} bounded candidates; ${generated.skippedDuplicates} duplicates, ${generated.skippedPreviouslyRejected} repeatedly rejected and ${generated.skippedInvalid} invalid proposals skipped. Awaiting historical out-of-sample evaluation.`,
        { candidateIds: generated.candidates.map((candidate) => candidate.id), skippedDuplicates: generated.skippedDuplicates, skippedPreviouslyRejected: generated.skippedPreviouslyRejected, skippedInvalid: generated.skippedInvalid });
    } catch (error) {
      return log(s, "error", error instanceof Error ? error.message : "Strategy candidate generation failed");
    }
  }), []);
  const recordStrategyEvaluation = useCallback((id: string, evaluation: CandidateEvaluation) => setState((s) => {
    try { const strategyRegistry = recordCandidateEvaluation(s.strategyRegistry, id, evaluation); return log({ ...s, strategyRegistry }, "decision", strategyRegistry.lastDecision, evaluation); }
    catch (error) { return log(s, "error", error instanceof Error ? error.message : "Strategy evaluation could not be recorded"); }
  }), []);
  const startStrategyTrial = useCallback((id: string) => setState((s) => {
    try {
      const strategyRegistry = startPaperTrial(s.strategyRegistry, id);
      const active = strategyRegistry.profiles.find((p) => p.id === strategyRegistry.activeProfileId);
      if (!active) return log(s, "error", "Paper trial has no active strategy profile");
      return log({ ...s, strategyRegistry, strategy: { ...active.params }, trialStartTradeCount: s.trades.length, trialPeakEquity: equityOf(s) }, "system", `Paper-only strategy trial started: ${id}`);
    } catch (error) { return log(s, "error", error instanceof Error ? error.message : "Paper trial could not start"); }
  }), []);
  const completeStrategyTrial = useCallback((id: string) => setState((s) => {
    try { const strategyRegistry = completePaperTrial(s.strategyRegistry, id); return log({ ...s, strategyRegistry, trialStartTradeCount: s.trades.length, trialPeakEquity: equityOf(s) }, "system", strategyRegistry.lastDecision); }
    catch (error) { return log(s, "error", error instanceof Error ? error.message : "Paper trial could not complete"); }
  }), []);
  const observeStrategyTrial = useCallback((observation: TrialObservation, policy: TrialPolicy) => setState((s) => {
    try {
      const result = observePaperTrial(s.strategyRegistry, observation, policy);
      if (!result.changed) return { ...s, strategyRegistry: result.registry };
      const active = result.registry.profiles.find((p) => p.id === result.registry.activeProfileId);
      return log({ ...s, strategyRegistry: result.registry, strategy: active ? { ...active.params } : s.strategy }, "risk", result.reason);
    } catch (error) { return log(s, "error", error instanceof Error ? error.message : "Paper trial observation failed"); }
  }), []);

  const stateRef = useRef(state);
  stateRef.current = state;
  const evaluateNow = useCallback((symbol: string) => evaluate((stateRef.current.candles[symbol] ?? []).slice(0, -1), stateRef.current.strategy), []);

  const value = useMemo<Ctx>(
    () => ({ state, equity: equityOf(state), placeOrder, closePosition, setRisk, setStrategy, setBot, killSwitch, resetKill, acceptProposal, dismissProposal, setLiveConfigured, setMode, evaluateNow, registerStrategyCandidate, generateStrategyCandidates, recordStrategyEvaluation, startStrategyTrial, completeStrategyTrial, observeStrategyTrial }),
    [state, placeOrder, closePosition, setRisk, setStrategy, setBot, killSwitch, resetKill, acceptProposal, dismissProposal, setLiveConfigured, setMode, evaluateNow, registerStrategyCandidate, generateStrategyCandidates, recordStrategyEvaluation, startStrategyTrial, completeStrategyTrial, observeStrategyTrial],
  );
  return <TradingContext.Provider value={value}>{children}</TradingContext.Provider>;
}

export function useTrading() {
  const c = useContext(TradingContext);
  if (!c) throw new Error("useTrading must be used inside TradingProvider");
  return c;
}

export { defaultStops };