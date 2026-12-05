import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertCircle, BarChart3, Play, TrendingDown, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel, RiskNotice } from "@/components/app/Panel";
import { runBacktestFn } from "@/lib/trading.functions";
import { DEFAULT_STRATEGY, TIMEFRAME_MS, type StrategyParams, type Timeframe } from "@/lib/trading/types";

export const Route = createFileRoute("/backtest")({
  head: () => ({
    meta: [
      { title: "Backtesting — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Historical strategy backtesting using Binance USD-M Futures OHLCV." },
      { property: "og:title", content: "Backtesting — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Historical strategy backtesting using Binance USD-M Futures OHLCV." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

type BacktestInput = {
  symbol: string;
  timeframe: Timeframe;
  from: number;
  to: number;
  strategy: StrategyParams;
  initialCapital: number;
  positionPct: number;
  leverage: number;
  feePct: number;
  slippagePct: number;
  maintenanceMarginPct: number;
  liquidationFeePct: number;
};

function localDateInput(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function pct(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function Page() {
  const today = new Date();
  const thirtyDaysAgo = new Date(today.getTime() - 30 * 86_400_000);
  const [symbol, setSymbol] = useState("BTC/USDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [fromDate, setFromDate] = useState(localDateInput(thirtyDaysAgo));
  const [toDate, setToDate] = useState(localDateInput(today));
  const [capital, setCapital] = useState("10000");
  const [positionPct, setPositionPct] = useState("10");
  const [leverage, setLeverage] = useState("1");
  const [feePct, setFeePct] = useState("0.04");
  const [slippagePct, setSlippagePct] = useState("0.02");
  const [maintenanceMarginPct, setMaintenanceMarginPct] = useState("0.5");
  const [liquidationFeePct, setLiquidationFeePct] = useState("0.5");
  const [validationError, setValidationError] = useState("");

  const mutation = useMutation({
    mutationFn: (data: BacktestInput) => runBacktestFn({ data }),
  });

  const result = mutation.data;
  const chartData = useMemo(
    () => result?.equity.map((point) => ({
      ...point,
      time: new Date(point.t).toLocaleDateString(),
    })) ?? [],
    [result],
  );

  function run() {
    setValidationError("");
    const from = new Date(`${fromDate}T00:00:00`).getTime();
    const to = new Date(`${toDate}T23:59:59.999`).getTime();
    const numeric = {
      initialCapital: Number(capital),
      positionPct: Number(positionPct),
      leverage: Number(leverage),
      feePct: Number(feePct),
      slippagePct: Number(slippagePct),
      maintenanceMarginPct: Number(maintenanceMarginPct),
      liquidationFeePct: Number(liquidationFeePct),
    };

    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
      setValidationError("Choose a valid date range. The end date must be after the start date.");
      return;
    }
    if (to > Date.now()) {
      setValidationError("The end date cannot be in the future.");
      return;
    }
    if (!Object.values(numeric).every(Number.isFinite)) {
      setValidationError("All numeric settings must contain valid numbers.");
      return;
    }
    const estimatedBars = Math.floor((to - from) / TIMEFRAME_MS[timeframe]) + 1;
    if (estimatedBars > 3_000) {
      setValidationError(`This range is about ${estimatedBars.toLocaleString()} candles. The safe limit is 3,000; shorten the date range or choose a higher timeframe.`);
      return;
    }
    if (numeric.initialCapital < 100 || numeric.initialCapital > 10_000_000) {
      setValidationError("Initial capital must be between $100 and $10,000,000.");
      return;
    }
    if (numeric.positionPct < 1 || numeric.positionPct > 100 || numeric.leverage < 1 || numeric.leverage > 20) {
      setValidationError("Position size must be 1–100% and leverage must be 1x–20x.");
      return;
    }
    if (numeric.feePct < 0 || numeric.feePct > 1 || numeric.slippagePct < 0 || numeric.slippagePct > 2) {
      setValidationError("Fee must be 0–1% and slippage must be 0–2% per fill.");
      return;
    }

    if (numeric.maintenanceMarginPct < 0 ||
      numeric.maintenanceMarginPct >= 100 / numeric.leverage || numeric.liquidationFeePct < 0 || numeric.liquidationFeePct > 20) {
      setValidationError("Maintenance margin must be below initial margin; liquidation fee must be 0–20%.");
      return;
    }

    mutation.mutate({
      symbol,
      timeframe,
      from,
      to,
      strategy: DEFAULT_STRATEGY,
      ...numeric,
    });
  }

  return (
    <div className="space-y-4">
      <Panel title="Historical Strategy Backtest">
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          <BarChart3 className="mt-0.5 h-4 w-4 shrink-0" />
          <p>Uses historical Binance USD-M Futures OHLCV candles and the current deterministic default strategy. This is a research simulation, not a live signal or a promise of future performance.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Futures symbol</span>
            <select value={symbol} onChange={(event) => setSymbol(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="BTC/USDT">BTC/USDT</option>
              <option value="ETH/USDT">ETH/USDT</option>
              <option value="BNB/USDT">BNB/USDT</option>
              <option value="SOL/USDT">SOL/USDT</option>
              <option value="XRP/USDT">XRP/USDT</option>
              <option value="DOGE/USDT">DOGE/USDT</option>
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Timeframe</span>
            <select value={timeframe} onChange={(event) => setTimeframe(event.target.value as Timeframe)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="5m">5 minutes</option>
              <option value="15m">15 minutes</option>
              <option value="1h">1 hour</option>
              <option value="4h">4 hours</option>
              <option value="1d">1 day</option>
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Start date</span>
            <Input type="date" value={fromDate} max={toDate} onChange={(event) => setFromDate(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">End date</span>
            <Input type="date" value={toDate} min={fromDate} max={localDateInput(today)} onChange={(event) => setToDate(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Initial capital (USD)</span>
            <Input type="number" min="100" max="10000000" step="100" value={capital} onChange={(event) => setCapital(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Max position notional (%)</span>
            <Input type="number" min="1" max="100" step="1" value={positionPct} onChange={(event) => setPositionPct(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Leverage</span>
            <Input type="number" min="1" max="20" step="1" value={leverage} onChange={(event) => setLeverage(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Trading fee per side (%)</span>
            <Input type="number" min="0" max="1" step="0.01" value={feePct} onChange={(event) => setFeePct(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Slippage per fill (%)</span>
            <Input type="number" min="0" max="2" step="0.01" value={slippagePct} onChange={(event) => setSlippagePct(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Maintenance margin assumption (%)</span>
            <Input type="number" min="0" max="19" step="0.1" value={maintenanceMarginPct} onChange={(event) => setMaintenanceMarginPct(event.target.value)} />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Liquidation fee assumption (%)</span>
            <Input type="number" min="0" max="20" step="0.01" value={liquidationFeePct} onChange={(event) => setLiquidationFeePct(event.target.value)} />
          </label>
        </div>

        {validationError && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{validationError}
          </div>
        )}
        {mutation.isError && (
          <div role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            Backtest failed: {mutation.error instanceof Error ? mutation.error.message : "Historical data is unavailable. Please try again."}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={run} disabled={mutation.isPending}>
            <Play className="mr-2 h-4 w-4" />{mutation.isPending ? "Fetching candles & testing…" : "Run backtest"}
          </Button>
          <span className="text-xs text-muted-foreground">Maximum 3,000 candles per run · No exchange credentials required</span>
        </div>
      </Panel>

      {mutation.isPending && (
        <Panel title="Running simulation">
          <p className="text-sm text-muted-foreground">Fetching trade candles, mark-price candles and actual funding settlements, then simulating entries, stops, targets and costs. No orders are sent.</p>
        </Panel>
      )}

      {result && (
        <>
          <Panel title={`Results · ${symbol} · ${timeframe}`}>
            <div className="mb-3 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
              Derivatives data: {result.derivativesDataSource}. Mark candles: {result.markPriceCandleCount.toLocaleString()} · Historical funding settlements: {result.fundingEventCount.toLocaleString()}. Margin model: {result.marginBracketSource}. {result.marginBracketFetchedAt ? `Bracket snapshot: ${new Date(result.marginBracketFetchedAt).toLocaleString()}.` : "No Binance account bracket credentials configured; using the manual flat-margin assumption."}
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Final equity" value={money(result.finalEquity)} />
              <Metric label="Total return" value={pct(result.totalReturnPct)} positive={result.totalReturnPct >= 0} />
              <Metric label="Maximum drawdown" value={`${result.maxDrawdownPct.toFixed(2)}%`} positive={false} />
              <Metric label="Win rate" value={`${result.winRatePct.toFixed(1)}%`} />
              <Metric label="Profit factor" value={result.profitFactor == null ? "N/A" : result.profitFactor.toFixed(2)} />
              <Metric label="Closed trades" value={String(result.trades.length)} />
              <Metric label="Net funding paid" value={money(result.fundingPaid)} positive={result.fundingPaid <= 0} />
              <Metric label="Liquidations" value={String(result.liquidationCount)} positive={result.liquidationCount === 0} />
              <Metric label="Candles tested" value={result.candleCount.toLocaleString()} />
              <Metric label="Initial capital" value={money(numericSafe(capital, 10_000))} />
            </div>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>Data: {result.candleSource}</span>
              <span>Fees: {feePct}% per side</span>
              <span>Slippage: {slippagePct}% per fill</span>
              <span>Position cap: {positionPct}%</span>
              <span>Leverage: {leverage}x</span>
              <span>Historical funding settlements: {result.fundingEventCount.toLocaleString()}</span>
              <span>Maintenance: {result.marginModel === "account-brackets-current" ? "current account tiers (applied retrospectively)" : `${maintenanceMarginPct}% (assumed)`}</span>
              <span>Liquidation fee: {liquidationFeePct}% (assumed)</span>
            </div>
          </Panel>

          <Panel title="Trade P&L breakdown">
            <p className="mb-3 text-xs text-muted-foreground">Trade-level accounting derived from closed positions. Gross P&L is reconstructed before recorded fees and funding; net P&L includes both.</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Gross P&L" value={money(result.performance.grossPnl)} positive={result.performance.grossPnl >= 0} />
              <Metric label="Net P&L" value={money(result.performance.netPnl)} positive={result.performance.netPnl >= 0} />
              <Metric label="Fees paid" value={money(result.performance.feesPaid)} positive={false} />
              <Metric label="Expectancy / trade" value={money(result.performance.expectancy)} positive={result.performance.expectancy >= 0} />
              <Metric label="Average winning trade" value={money(result.performance.averageWin)} positive={result.performance.averageWin >= 0} />
              <Metric label="Average losing trade" value={money(result.performance.averageLoss)} positive={false} />
              <Metric label="Best trade" value={money(result.performance.bestTrade)} positive={result.performance.bestTrade >= 0} />
              <Metric label="Worst trade" value={money(result.performance.worstTrade)} positive={false} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Average holding time: {(result.performance.averageHoldingMs / 3_600_000).toFixed(2)} hours · Net P&L is the sum of closed-trade results and should reconcile with final equity less initial capital, subject to any unclosed/unrealized state at a measurement boundary.</p>
          </Panel>

          <Panel title="Out-of-sample holdout · 70/30">
            <p className="mb-3 text-xs text-muted-foreground">
              The first 70% of candles are indicator/training history only. New positions are blocked until the final 30% begins; no random shuffling is used.
            </p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="OOS return" value={pct(result.outOfSample.result.totalReturnPct)} positive={result.outOfSample.result.totalReturnPct >= 0} />
              <Metric label="OOS max drawdown" value={`${result.outOfSample.result.maxDrawdownPct.toFixed(2)}%`} positive={false} />
              <Metric label="OOS win rate" value={`${result.outOfSample.result.winRatePct.toFixed(1)}%`} />
              <Metric label="OOS trades" value={String(result.outOfSample.result.trades.length)} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Split: {result.outOfSample.trainingCandles.toLocaleString()} history candles / {result.outOfSample.testCandles.toLocaleString()} unseen test candles · Boundary: {new Date(result.outOfSample.splitAt).toLocaleString()}
            </p>
          </Panel>

          <Panel title="Walk-forward validation · rolling windows">
            <p className="mb-3 text-xs text-muted-foreground">
              Fixed strategy parameters are tested on successive unseen windows. This is not parameter optimization or model training.
            </p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Completed folds" value={String(result.walkForward.folds.length)} />
              <Metric label="Average fold return" value={pct(result.walkForward.averageReturnPct)} positive={result.walkForward.averageReturnPct >= 0} />
              <Metric label="Average max drawdown" value={`${result.walkForward.averageMaxDrawdownPct.toFixed(2)}%`} positive={false} />
              <Metric label="Profitable folds" value={`${result.walkForward.profitableFolds}/${result.walkForward.folds.length}`} />
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">Fold</th><th className="py-2 pr-3">Test start</th><th className="py-2 pr-3">Return</th><th className="py-2 pr-3">Max DD</th><th className="py-2">Trades</th>
                </tr></thead>
                <tbody>{result.walkForward.folds.map((fold) => (
                  <tr key={fold.index} className="border-b border-border/60">
                    <td className="py-2 pr-3">{fold.index}</td>
                    <td className="py-2 pr-3">{new Date(fold.testStart).toLocaleDateString()}</td>
                    <td className={`py-2 pr-3 num ${fold.result.totalReturnPct >= 0 ? "text-profit" : "text-loss"}`}>{pct(fold.result.totalReturnPct)}</td>
                    <td className="py-2 pr-3 num">{fold.result.maxDrawdownPct.toFixed(2)}%</td>
                    <td className="py-2 num">{fold.result.trades.length}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Each fold starts with the configured initial capital. Returns are not compounded across folds. The training window is 50% and each test window is 20% of the downloaded history.</p>
          </Panel>

          <Panel title="Equity curve">
            {chartData.length ? (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="time" minTickGap={32} tick={{ fontSize: 11 }} />
                    <YAxis width={76} tick={{ fontSize: 11 }} tickFormatter={(value: number) => money(value)} />
                    <Tooltip formatter={(value) => money(Number(value))} labelFormatter={(label) => `Date: ${label}`} />
                    <Area type="monotone" dataKey="equity" stroke="hsl(var(--primary))" fill="url(#equityFill)" strokeWidth={2} dot={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="text-sm text-muted-foreground">No equity points were produced for this range.</p>}
          </Panel>

          <Panel title="Trade history">
            {result.trades.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No trades met the strategy rules during this period. This is a valid result; the system does not force trades.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3">Side</th><th className="py-2 pr-3">Quantity</th><th className="py-2 pr-3">Entry</th><th className="py-2 pr-3">Exit</th><th className="py-2 pr-3">P&amp;L</th><th className="py-2 pr-3">Fees</th><th className="py-2 pr-3">Funding</th><th className="py-2 pr-3">Opened</th><th className="py-2">Exit reason</th>
                  </tr></thead>
                  <tbody>{result.trades.map((trade) => (
                    <tr key={trade.id} className="border-b border-border/60">
                      <td className={`py-2 pr-3 font-medium ${trade.side === "long" ? "text-profit" : "text-loss"}`}>{trade.side.toUpperCase()}</td>
                      <td className="num py-2 pr-3">{trade.qty.toFixed(5)}</td>
                      <td className="num py-2 pr-3">{money(trade.entry)}</td>
                      <td className="num py-2 pr-3">{money(trade.exit)}</td>
                      <td className={`num py-2 pr-3 font-medium ${trade.pnl >= 0 ? "text-profit" : "text-loss"}`}>{money(trade.pnl)}</td>
                      <td className="num py-2 pr-3">{money(trade.fees)}</td>
                      <td className="num py-2 pr-3">{money(trade.fundingPaid ?? 0)}</td>
                      <td className="py-2 pr-3">{new Date(trade.openedAt).toLocaleString()}</td>
                      <td className="py-2">{trade.reason}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        {result && result.totalReturnPct >= 0 ? <TrendingUp className="mt-0.5 h-4 w-4 shrink-0" /> : <TrendingDown className="mt-0.5 h-4 w-4 shrink-0" />}
        Backtests use historical Binance USD-M funding settlements and their associated settlement mark prices, plus historical mark-price OHLC for liquidation triggers. The liquidation threshold still uses a simplified maintenance-margin formula: exchange leverage brackets, position-specific maintenance tiers, isolated/cross margin, insurance-fund execution and exact liquidation fees are not modeled. Mark-price candles are timeframe OHLC, so intrabar sequencing remains approximate; liquidation is prioritized over stops/targets when both are touched. Historical results do not predict future results. The strategy is deterministic and is not a machine-learning predictor.
      </div>
      <RiskNotice />
    </div>
  );
}

function numericSafe(value: string, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function Metric({ label, value, positive }: { label: string; value: string; positive?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${positive === undefined ? "" : positive ? "text-profit" : "text-loss"}`}>{value}</p>
    </div>
  );
}
