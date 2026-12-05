import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { AlertCircle, BrainCircuit, Play, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel, RiskNotice } from "@/components/app/Panel";
import { getMultiTimeframeSignal } from "@/lib/trading.functions";
import { DEFAULT_STRATEGY, TIMEFRAME_MS, type Timeframe } from "@/lib/trading/types";

export const Route = createFileRoute("/strategy")({
  head: () => ({
    meta: [
      { title: "Strategy & AI — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Independent multi-timeframe market analysis with deterministic risk-aware signals." },
      { property: "og:title", content: "Strategy & AI — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Independent multi-timeframe market analysis with deterministic risk-aware signals." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

type AnalysisInput = {
  symbol: string;
  timeframe: Timeframe;
  higherTimeframe: Timeframe;
  from: number;
  to: number;
  strategy: typeof DEFAULT_STRATEGY;
};

const SYMBOLS = ["BTC/USDT", "ETH/USDT", "BNB/USDT", "SOL/USDT", "XRP/USDT", "DOGE/USDT"];
const TIMEFRAMES: Timeframe[] = ["5m", "15m", "1h", "4h"];

function Page() {
  const [symbol, setSymbol] = useState("BTC/USDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [higherTimeframe, setHigherTimeframe] = useState<Timeframe>("4h");
  const [days, setDays] = useState("90");
  const [validationError, setValidationError] = useState("");
  const mutation = useMutation({
    mutationFn: (data: AnalysisInput) => getMultiTimeframeSignal({ data }),
  });
  const result = mutation.data;

  function runAnalysis() {
    setValidationError("");
    const countDays = Number(days);
    if (!Number.isInteger(countDays) || countDays < 7 || countDays > 365) {
      setValidationError("Choose a history window between 7 and 365 days.");
      return;
    }
    if (TIMEFRAME_MS[higherTimeframe] <= TIMEFRAME_MS[timeframe] ||
      TIMEFRAME_MS[higherTimeframe] % TIMEFRAME_MS[timeframe] !== 0) {
      setValidationError("The higher timeframe must be a larger aligned interval.");
      return;
    }
    const to = Date.now();
    const from = to - countDays * 86_400_000;
    const estimatedBaseBars = Math.ceil((to - from) / TIMEFRAME_MS[timeframe]);
    const estimatedHigherBars = Math.ceil((to - from) / TIMEFRAME_MS[higherTimeframe]);
    if (estimatedBaseBars > 3_000 || estimatedHigherBars > 3_000) {
      setValidationError("This range exceeds the 3,000-candle safety limit for one of the selected timeframes. Reduce days or select a higher interval.");
      return;
    }
    mutation.mutate({ symbol, timeframe, higherTimeframe, from, to, strategy: DEFAULT_STRATEGY });
  }

  return (
    <div className="space-y-4">
      <Panel title="Independent Multi-Timeframe Analysis">
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          <BrainCircuit className="mt-0.5 h-4 w-4 shrink-0" />
          <p>Both timeframes are fetched independently from Binance USD-M Futures. Only fully closed candles are analyzed. The strategy is deterministic indicator logic, not an AI price predictor. This tool generates research signals only; it never places orders.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Futures symbol</span>
            <select value={symbol} onChange={(event) => setSymbol(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {SYMBOLS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Primary timeframe</span>
            <select value={timeframe} onChange={(event) => {
              const next = event.target.value as Timeframe;
              setTimeframe(next);
              if (TIMEFRAME_MS[higherTimeframe] <= TIMEFRAME_MS[next] || TIMEFRAME_MS[higherTimeframe] % TIMEFRAME_MS[next] !== 0) {
                setHigherTimeframe(TIMEFRAMES.find((item) => TIMEFRAME_MS[item] > TIMEFRAME_MS[next] && TIMEFRAME_MS[item] % TIMEFRAME_MS[next] === 0) ?? "1d");
              }
            }} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {TIMEFRAMES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Independent higher timeframe</span>
            <select value={higherTimeframe} onChange={(event) => setHigherTimeframe(event.target.value as Timeframe)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {TIMEFRAMES.filter((item) => TIMEFRAME_MS[item] > TIMEFRAME_MS[timeframe] && TIMEFRAME_MS[item] % TIMEFRAME_MS[timeframe] === 0).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">History window (days)</span>
            <Input type="number" min="7" max="365" step="1" value={days} onChange={(event) => setDays(event.target.value)} />
          </label>
        </div>
        {validationError && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{validationError}
          </div>
        )}
        {mutation.isError && (
          <div role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            Analysis failed: {mutation.error instanceof Error ? mutation.error.message : "Market data is unavailable. Try again later."}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={runAnalysis} disabled={mutation.isPending}>
            <Play className="mr-2 h-4 w-4" />{mutation.isPending ? "Fetching independent feeds…" : "Analyze market"}
          </Button>
          <span className="text-xs text-muted-foreground">Read-only · Up to 3,000 candles per timeframe · No API key required</span>
        </div>
      </Panel>

      {mutation.isPending && (
        <Panel title="Validating market context">
          <p className="text-sm text-muted-foreground">Fetching the primary and higher timeframe separately, removing open candles, validating OHLCV integrity and evaluating the deterministic strategy.</p>
        </Panel>
      )}

      {result && (
        <>
          <Panel title={`Signal · ${result.symbol} · ${result.timeframe} / ${result.higherTimeframe}`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`rounded-md px-3 py-1.5 text-sm font-bold ${result.signal.side === "long" ? "bg-profit/15 text-profit" : result.signal.side === "short" ? "bg-loss/15 text-loss" : "bg-muted text-muted-foreground"}`}>
                {result.signal.side === "none" ? "NO TRADE" : result.signal.side.toUpperCase()}
              </span>
              <span className="text-sm text-muted-foreground">Setup score <strong className="num text-foreground">{result.signal.score}/100</strong></span>
              <span className="text-sm text-muted-foreground">HTF trend <strong className="text-foreground">{result.signal.htfTrend.toUpperCase()}</strong></span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Last closed price" value={formatPrice(result.signal.price)} />
              <Metric label="Stop loss reference" value={result.signal.stop == null ? "—" : formatPrice(result.signal.stop)} />
              <Metric label="Take-profit reference" value={result.signal.takeProfit == null ? "—" : formatPrice(result.signal.takeProfit)} />
              <Metric label="Primary / HTF candles" value={`${result.primaryCandleCount} / ${result.higherTimeframeCandleCount}`} />
            </div>
            <div className="mt-4 rounded-lg border border-border p-3">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4" />Signal reasoning</h3>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                {result.signal.reasons.map((reason, index) => <li key={index}>• {reason}</li>)}
              </ul>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Source: {result.source} · Fetched {new Date(result.fetchedAt).toLocaleString()} · The signal is not an execution instruction.</p>
          </Panel>
          <Panel title="Market Data Freshness">
            <div className="grid gap-3 md:grid-cols-2">
              {(["primary", "higher"] as const).map((feed) => {
                const item = result.freshness[feed];
                return (
                  <div key={feed} className="rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{feed === "primary" ? "Primary timeframe" : "Higher timeframe"}</p>
                      <span className={`text-xs font-semibold ${item.fresh ? "text-profit" : "text-loss"}`}>{item.fresh ? "FRESH" : "STALE / UNAVAILABLE"}</span>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{item.latestCloseAt == null ? "No closed candle timestamp" : `Last close: ${new Date(item.latestCloseAt).toLocaleString()}`}</p>
                    <p className="text-xs text-muted-foreground">{item.ageMs == null ? "Age unavailable" : `Age: ${Math.round(item.ageMs / 1000)} seconds · Limit: ${Math.round(item.maxAgeMs / 1000)} seconds`}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{item.explanation}</p>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">A stale or unavailable feed blocks the final decision. Freshness is checked against the last fully closed candle, not the server fetch time alone.</p>
          </Panel>
          <Panel title="Confluence Decision Engine">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Combined directional score" value={`${result.confluence.score}/100`} />
              <Metric label="Supporting components" value={String(result.confluence.agreementCount)} />
              <Metric label="Opposing components" value={String(result.confluence.conflictCount)} />
              <Metric label="Base strategy score" value={`${result.baseSignal.score}/100`} />
            </div>
            <div className="mt-3 space-y-2">
              {result.confluence.components.map((component) => (
                <div key={component.name} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">{component.name}</p>
                    <p className="text-xs text-muted-foreground">{component.note}</p>
                  </div>
                  <span className={`text-xs font-semibold ${component.direction === "bullish" ? "text-profit" : component.direction === "bearish" ? "text-loss" : "text-muted-foreground"}`}>{component.direction.toUpperCase()}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-sm font-semibold">{result.noTrade ? "NO TRADE · Confluence gate blocked entry" : "Confluence gate passed"}</p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                {result.confluence.reasons.map((reason, index) => <li key={index}>• {reason}</li>)}
              </ul>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{result.confluence.explanation}</p>
          </Panel>
          <Panel title="Market Structure · BOS / CHoCH / Liquidity">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Structure bias" value={result.marketStructure.bias.toUpperCase()} />
              <Metric label="Latest event" value={result.marketStructure.event.replaceAll("_", " ")} />
              <Metric label="Confirmed swing high" value={result.marketStructure.swingHigh == null ? "—" : formatPrice(result.marketStructure.swingHigh)} />
              <Metric label="Confirmed swing low" value={result.marketStructure.swingLow == null ? "—" : formatPrice(result.marketStructure.swingLow)} />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{result.marketStructure.explanation}</p>
            <p className="mt-2 text-xs text-muted-foreground">Swing points are confirmed only after two subsequent candles. This reduces repainting but delays pivot confirmation. Structure analysis is contextual evidence, not an entry signal by itself.</p>
          </Panel>
          <Panel title="Order Blocks & Fair Value Gaps">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <h3 className="mb-2 text-sm font-semibold">Latest valid Order Block</h3>
                {result.priceAction.orderBlock ? (
                  <>
                    <p className="text-sm font-semibold">{result.priceAction.orderBlock.side.toUpperCase()}</p>
                    <p className="mt-1 text-sm text-muted-foreground">Zone: {formatPrice(result.priceAction.orderBlock.low)} – {formatPrice(result.priceAction.orderBlock.high)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Age: {result.priceAction.orderBlock.ageCandles} candles · Formed: {new Date(result.priceAction.orderBlock.formedAt).toLocaleString()}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{result.priceAction.orderBlock.definition}</p>
                  </>
                ) : <p className="text-sm text-muted-foreground">No uninvalidated order-block candidate found.</p>}
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <h3 className="mb-2 text-sm font-semibold">Latest unfilled Fair Value Gap</h3>
                {result.priceAction.fairValueGap ? (
                  <>
                    <p className="text-sm font-semibold">{result.priceAction.fairValueGap.side.toUpperCase()}</p>
                    <p className="mt-1 text-sm text-muted-foreground">Gap: {formatPrice(result.priceAction.fairValueGap.low)} – {formatPrice(result.priceAction.fairValueGap.high)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Age: {result.priceAction.fairValueGap.ageCandles} candles · Formed: {new Date(result.priceAction.fairValueGap.formedAt).toLocaleString()}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{result.priceAction.fairValueGap.definition}</p>
                  </>
                ) : <p className="text-sm text-muted-foreground">No unfilled three-candle gap found.</p>}
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{result.priceAction.explanation} Full candle ranges define order blocks; FVGs are marked filled once price trades through the far boundary.</p>
          </Panel>
          <Panel title="Liquidity Pools · Equal Highs / Lows">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <h3 className="mb-2 text-sm font-semibold">Buy-side liquidity · above highs</h3>
                {result.liquidityPools.buySide.length ? result.liquidityPools.buySide.map((pool, index) => (
                  <div key={index} className="border-t border-border py-2 first:border-0">
                    <p className="text-sm font-semibold">{formatPrice(pool.level)} · {pool.touches} touches</p>
                    <p className="text-xs text-muted-foreground">{pool.swept ? "Swept" : "Not swept"} · Last pivot {new Date(pool.lastSeenAt).toLocaleString()}</p>
                  </div>
                )) : <p className="text-sm text-muted-foreground">No confirmed equal-high cluster.</p>}
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <h3 className="mb-2 text-sm font-semibold">Sell-side liquidity · below lows</h3>
                {result.liquidityPools.sellSide.length ? result.liquidityPools.sellSide.map((pool, index) => (
                  <div key={index} className="border-t border-border py-2 first:border-0">
                    <p className="text-sm font-semibold">{formatPrice(pool.level)} · {pool.touches} touches</p>
                    <p className="text-xs text-muted-foreground">{pool.swept ? "Swept" : "Not swept"} · Last pivot {new Date(pool.lastSeenAt).toLocaleString()}</p>
                  </div>
                )) : <p className="text-sm text-muted-foreground">No confirmed equal-low cluster.</p>}
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{result.liquidityPools.explanation} Cluster tolerance: {(result.liquidityPools.tolerancePct * 100).toFixed(2)}%.</p>
          </Panel>
          <Panel title="Fibonacci Retracement">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Metric label="Impulse direction" value={result.fibonacci.direction.toUpperCase()} />
              <Metric label="Swing low" value={result.fibonacci.swingLow == null ? "—" : formatPrice(result.fibonacci.swingLow)} />
              <Metric label="Swing high" value={result.fibonacci.swingHigh == null ? "—" : formatPrice(result.fibonacci.swingHigh)} />
            </div>
            {result.fibonacci.levels.length > 0 ? (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {result.fibonacci.levels.map((level) => <div key={level.ratio} className="rounded-lg border border-border p-2"><p className="text-xs text-muted-foreground">{(level.ratio * 100).toFixed(1)}%</p><p className="mt-1 text-sm font-semibold tabular-nums">{formatPrice(level.price)}</p></div>)}
              </div>
            ) : <p className="mt-3 text-sm text-muted-foreground">{result.fibonacci.explanation}</p>}
            <p className="mt-3 text-xs text-muted-foreground">{result.fibonacci.explanation}</p>
          </Panel>
          <Panel title="Ichimoku Cloud · 9 / 26 / 52">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Cloud trend" value={result.ichimoku.trend.toUpperCase()} />
              <Metric label="Tenkan-sen" value={result.ichimoku.tenkan == null ? "—" : formatPrice(result.ichimoku.tenkan)} />
              <Metric label="Kijun-sen" value={result.ichimoku.kijun == null ? "—" : formatPrice(result.ichimoku.kijun)} />
              <Metric label="Chikou reference" value={result.ichimoku.chikouReference == null ? "—" : formatPrice(result.ichimoku.chikouReference)} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Metric label="Current aligned Senkou A" value={result.ichimoku.senkouA == null ? "—" : formatPrice(result.ichimoku.senkouA)} />
              <Metric label="Current aligned Senkou B" value={result.ichimoku.senkouB == null ? "—" : formatPrice(result.ichimoku.senkouB)} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{result.ichimoku.explanation}</p>
          </Panel>
          {result.noTrade && (
            <div className="rounded-lg border border-border bg-muted/20 p-3 text-sm text-muted-foreground">
              No trade was approved by the strategy. Do not force an entry when trend confirmation, data sufficiency or setup score is missing.
            </div>
          )}
        </>
      )}
      <RiskNotice />
    </div>
  );
}

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(value);
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 break-all text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
