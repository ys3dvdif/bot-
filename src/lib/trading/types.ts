export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Side = "long" | "short";
export type Timeframe = "5m" | "15m" | "1h" | "4h" | "1d";
export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export type StrategyParams = {
  emaFast: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiOverbought: number;
  rsiOversold: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  bbPeriod: number;
  bbStdDev: number;
  atrPeriod: number;
  volumePeriod: number;
  volumeMultiplier: number;
  srLookback: number;
  htfMultiplier: number; // higher timeframe = N x primary
  requireHtfConfirmation: boolean;
  minScore: number; // 0-100 threshold to emit a signal
  atrStopMult: number;
  atrTakeProfitMult: number;
};

export const DEFAULT_STRATEGY: StrategyParams = {
  emaFast: 12,
  emaSlow: 26,
  rsiPeriod: 14,
  rsiOverbought: 70,
  rsiOversold: 30,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  bbPeriod: 20,
  bbStdDev: 2,
  atrPeriod: 14,
  volumePeriod: 20,
  volumeMultiplier: 1.2,
  srLookback: 50,
  htfMultiplier: 4,
  requireHtfConfirmation: true,
  minScore: 60,
  atrStopMult: 1.5,
  atrTakeProfitMult: 3,
};

export type RiskSettings = {
  stopLossPct: number;
  takeProfitPct: number;
  maxPositionPct: number; // max notional per position as % of equity
  maxRiskPerTradePct: number; // maximum planned loss at stop as % of equity
  maxDailyLossPct: number;
  maxLeverage: number;
  cooldownMinutes: number;
  maxOpenPositions: number;
  requireConfirmation: boolean;
  killSwitch: boolean;
};

export const DEFAULT_RISK: RiskSettings = {
  stopLossPct: 2,
  takeProfitPct: 4,
  maxPositionPct: 10,
  maxRiskPerTradePct: 1,
  maxDailyLossPct: 3,
  maxLeverage: 3,
  cooldownMinutes: 15,
  maxOpenPositions: 3,
  requireConfirmation: true,
  killSwitch: false,
};

export type Signal = {
  side: Side | "none";
  score: number;
  reasons: string[];
  price: number;
  stop: number | null;
  takeProfit: number | null;
  htfTrend: "up" | "down" | "flat";
};

export type OrderRequest = {
  symbol: string;
  side: Side;
  qty: number;
  price: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  confirmed: boolean;
};

export type Position = {
  id: string;
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAt: number;
};

export type Trade = {
  id: string;
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  exit: number;
  pnl: number;
  fees: number;
  fundingPaid?: number;
  openedAt: number;
  closedAt: number;
  reason: string;
};

export type TradingMode = "paper" | "live";