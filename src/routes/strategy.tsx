import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, AlertCircle, ArrowRight, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/strategy")({
  head: () => ({
    meta: [
      { title: "TheTrueTrade Research — Yaqoobi AI Trading Bot" },
      { name: "description", content: "TheTrueTrade-only research status and verified market-data capabilities." },
      { property: "og:title", content: "TheTrueTrade Research — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "TheTrueTrade-only research status and verified market-data capabilities." },
      { property: "og:type", content: "website" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="TheTrueTrade Strategy Research">
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold">Multi-timeframe candle signals are not enabled</p>
            <p className="text-sm text-muted-foreground">
              The currently documented TheTrueTrade public API exposes contract summaries and order-book snapshots, but no documented historical OHLCV/candlestick endpoint. This page therefore does not fetch Binance data or present synthetic candles as TheTrueTrade market history.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Activity className="h-4 w-4" /> Available now
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Public TheTrueTrade perpetual contract summaries</li>
              <li>Live order-book snapshots and spread/depth analysis</li>
              <li>Session quality, sampling, latency and forward-outcome diagnostics</li>
            </ul>
          </div>
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="h-4 w-4" /> Required before candle strategy validation
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>A documented and verified TheTrueTrade OHLCV source</li>
              <li>Historical coverage and timestamp/freshness validation</li>
              <li>Chronological out-of-sample tests on verified source data</li>
            </ul>
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Imported CSV backtests remain available as offline research, but the bot cannot independently verify their original exchange or provenance. Order-book forward outcomes are descriptive research, not calibrated predictions or trade instructions.
        </p>
        <div className="mt-4">
          <Button asChild>
            <Link to="/markets">
              Open TheTrueTrade Markets <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </Panel>
      <RiskNotice />
    </div>
  );
}
