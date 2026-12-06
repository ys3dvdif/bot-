import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Pause, Play, RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/Panel";
import { getTheTrueTradeMarkets, getTheTrueTradeOrderBook } from "@/lib/trading.functions";
import {
  controlTheTrueTradeDemoCloud,
  getTheTrueTradeDemoCloudState,
} from "@/lib/trading/thetruetrade-demo-cloud.functions";
import { analyzeTheTrueTradeOrderBook } from "@/lib/trading/orderbook-intelligence";
import {
  createTheTrueTradePaperState,
  paperUnrealizedPnl,
  type TheTrueTradePaperState,
} from "@/lib/trading/thetruetrade-paper";

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
const stamp = (n: number | null) => n == null ? "—" : new Date(n).toLocaleTimeString();

export function TheTrueTradePaperPanel() {
  const fetchMarkets = useServerFn(getTheTrueTradeMarkets);
  const fetchBook = useServerFn(getTheTrueTradeOrderBook);
  const fetchCloudState = useServerFn(getTheTrueTradeDemoCloudState);
  const controlCloud = useServerFn(controlTheTrueTradeDemoCloud);
  const [controlError, setControlError] = useState<string | null>(null);

  const cloudQuery = useQuery({
    queryKey: ["thetruetrade-cloud-demo"],
    queryFn: () => fetchCloudState(),
    refetchInterval: 10_000,
    retry: false,
  });
  const cloud = cloudQuery.data?.ok ? cloudQuery.data : null;
  const paper: TheTrueTradePaperState = cloud?.state ?? createTheTrueTradePaperState();
  const tickerId = cloud?.tickerId ?? "BTCUSDT-PERP";

  const marketsQuery = useQuery({
    queryKey: ["thetruetrade-paper-markets"],
    queryFn: () => fetchMarkets(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const markets = marketsQuery.data?.ok ? marketsQuery.data.markets : [];
  const selected = markets.find((market) => market.tickerId === tickerId) ?? null;

  const bookQuery = useQuery({
    queryKey: ["thetruetrade-cloud-paper-book", tickerId],
    queryFn: () => fetchBook({ data: { tickerId } }),
    enabled: Boolean(tickerId),
    // Keep the start gate supplied with a recent quote even while the cloud engine is paused.
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const book = bookQuery.data?.ok ? bookQuery.data.book : null;
  const intelligence = useMemo(() => book ? analyzeTheTrueTradeOrderBook(book) : null, [book]);
  const unrealized = paper.position && intelligence ? paperUnrealizedPnl(paper.position, intelligence) : null;
  const equity = paper.balance + (unrealized ?? 0);
  const trades = cloud?.trades ?? [];
  const winCount = trades.filter((trade) => trade.net_pnl > 0).length;
  const quoteAgeMs = book ? Date.now() - book.timestamp : null;
  const canStart = Boolean(
    cloud && !cloud.emergencyStop && book && intelligence?.quality === "fresh" &&
    quoteAgeMs !== null && quoteAgeMs >= 0 && quoteAgeMs <= 30_000,
  );
  const startBlockedReason = !cloud
    ? "Connecting to the persistent cloud demo state."
    : cloud.emergencyStop
      ? "The cloud demo emergency stop is active. Reset it before starting."
      : !book
        ? bookQuery.data && !bookQuery.data.ok
          ? bookQuery.data.error
          : "Waiting for a public TheTrueTrade order-book snapshot."
        : intelligence?.quality !== "fresh"
          ? intelligence?.explanation ?? "The order-book snapshot is not valid yet."
          : quoteAgeMs === null || quoteAgeMs < 0
            ? "The exchange timestamp is invalid or in the future."
            : quoteAgeMs > 30_000
              ? "The order-book snapshot is stale. Waiting for a fresh quote."
              : null;

  const runControl = async (action: "start" | "stop" | "emergency_stop" | "reset_emergency") => {
    setControlError(null);
    try {
      const result = await controlCloud({ data: { action } });
      if (!result.ok) {
        setControlError(result.error);
        return;
      }
      await cloudQuery.refetch();
    } catch (error) {
      setControlError(error instanceof Error ? error.message : "Cloud demo control failed.");
    }
  };

  return (
    <Panel title="TheTrueTrade · cloud paper trading" action={<Badge variant="outline">No real orders</Badge>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={cloud?.enabled ? "default" : "secondary"}>
            {cloud?.enabled ? "Cloud worker · active" : cloud?.emergencyStop ? "Emergency stop" : "Cloud demo · paused"}
          </Badge>
          <Button
            onClick={() => void runControl(cloud?.enabled ? "stop" : "start")}
            disabled={!cloud || (!cloud.enabled && !canStart) || (cloud.emergencyStop && !cloud.enabled)}
          >
            {cloud?.enabled ? <><Pause className="mr-2 h-4 w-4" />Stop demo</> : <><Play className="mr-2 h-4 w-4" />Start demo</>}
          </Button>
          <Button variant="outline" size="icon" onClick={() => { void cloudQuery.refetch(); void marketsQuery.refetch(); void bookQuery.refetch(); }} aria-label="Refresh TheTrueTrade data">
            <RefreshCw className="h-4 w-4" />
          </Button>
          {cloud && !cloud.emergencyStop && (
            <Button variant="destructive" onClick={() => void runControl("emergency_stop")}>
              <ShieldAlert className="mr-2 h-4 w-4" />Emergency stop
            </Button>
          )}
          {cloud?.emergencyStop && (
            <Button variant="outline" onClick={() => void runControl("reset_emergency")}>Reset emergency stop</Button>
          )}
        </div>

        {controlError && <p className="text-sm text-destructive">{controlError}</p>}
        {cloud && !cloud.enabled && startBlockedReason && (
          <p className="text-xs text-muted-foreground" role="status">Start is paused: {startBlockedReason}</p>
        )}

        {!cloud && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            <p className="font-medium">Cloud demo storage is not ready.</p>
            <p className="mt-1 text-muted-foreground">{cloudQuery.data && !cloudQuery.data.ok ? cloudQuery.data.error : "Connecting to the persistent demo engine…"}</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Demo equity</p><p className="num text-lg font-semibold">{money(equity)} USDT</p></div>
          <div><p className="text-xs text-muted-foreground">Demo balance</p><p className="num text-lg font-semibold">{money(paper.balance)} USDT</p></div>
          <div><p className="text-xs text-muted-foreground">Closed trades</p><p className="num text-lg font-semibold">{trades.length}</p></div>
          <div><p className="text-xs text-muted-foreground">Win rate</p><p className="num text-lg font-semibold">{trades.length ? (winCount / trades.length * 100).toFixed(1) + "%" : "—"}</p></div>
        </div>

        <div className="rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">TheTrueTrade public order book · {paper.symbol}</p>
            <Badge variant="outline">{intelligence?.quality ?? (bookQuery.isError ? "unavailable" : "loading")}</Badge>
          </div>
          {intelligence?.quality === "fresh" ? (
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div><p className="text-xs text-muted-foreground">Mid price</p><p className="num font-semibold">{money(intelligence.midPrice!)}</p></div>
              <div><p className="text-xs text-muted-foreground">Spread</p><p className="num font-semibold">{intelligence.spreadBps!.toFixed(2)} bps</p></div>
              <div><p className="text-xs text-muted-foreground">Depth imbalance</p><p className="num font-semibold">{(intelligence.imbalance! * 100).toFixed(1)}%</p></div>
              <div><p className="text-xs text-muted-foreground">Microprice edge</p><p className="num font-semibold">{intelligence.micropriceEdgeBps!.toFixed(2)} bps</p></div>
            </div>
          ) : <p className="mt-2 text-xs text-muted-foreground">{bookQuery.data && !bookQuery.data.ok ? bookQuery.data.error : intelligence?.explanation ?? "Waiting for a valid TheTrueTrade order book."}</p>}
          <p className="mt-2 text-xs text-muted-foreground">Exchange snapshot: {stamp(book?.timestamp ?? cloud?.lastSnapshotAt ?? null)} · browser quote refreshes every 10 seconds.</p>
          {selected && <p className="mt-1 text-xs text-muted-foreground">Contract: {selected.baseCurrency}/{selected.quoteCurrency} · server worker contract: {tickerId}</p>}
        </div>

        <div className="rounded-md bg-muted/40 p-3 text-sm">
          <div className="flex items-center gap-2"><Activity className="h-4 w-4" /><span className="font-medium">Cloud engine decision</span></div>
          <p className="mt-1 text-muted-foreground">{paper.lastMessage}</p>
          <p className="mt-1 text-xs text-muted-foreground">Cloudflare Cron invokes the server worker once per minute, stores state/trades in Cloudflare D1, and continues independently of the browser. Entry requires 3 consecutive fresh order-book pressure snapshots. Fixed demo notional: 100 USDT; stop 0.4%; target 0.6%; estimated taker fee 0.05% per side; no leverage.</p>
          <p className="mt-1 text-xs text-muted-foreground">Daily loss stop: {cloud?.dailyLossLimitPct ?? 2}% of the UTC day-start demo balance. Last server tick: {stamp(cloud?.lastTickAt ?? null)}.</p>
          {cloud?.lastError && <p className="mt-2 text-xs text-destructive">Worker error: {cloud.lastError}</p>}
        </div>

        {paper.position && (
          <div className="rounded-md border border-border p-3">
            <div className="flex flex-wrap justify-between gap-2">
              <p className="font-medium">Open demo {paper.position.side.toUpperCase()}</p>
              <Badge variant="outline">Unrealized {unrealized == null ? "—" : money(unrealized) + " USDT"}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
              <div><p className="text-xs text-muted-foreground">Entry</p><p className="num">{money(paper.position.entryPrice)}</p></div>
              <div><p className="text-xs text-muted-foreground">Quantity</p><p className="num">{paper.position.qty.toFixed(6)}</p></div>
              <div><p className="text-xs text-muted-foreground">Stop loss</p><p className="num">{money(paper.position.stopLoss)}</p></div>
              <div><p className="text-xs text-muted-foreground">Take profit</p><p className="num">{money(paper.position.takeProfit)}</p></div>
            </div>
          </div>
        )}

        <div>
          <p className="mb-2 text-sm font-medium">Persistent demo trade history</p>
          {trades.length === 0 ? <p className="text-xs text-muted-foreground">No cloud demo trades closed yet.</p> : (
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {trades.slice(0, 12).map((trade) => (
                <div key={trade.trade_id} className="grid grid-cols-[1fr_auto] gap-2 border-b border-border/60 pb-2 text-xs">
                  <div><p className="font-medium">{trade.side.toUpperCase()} · {new Date(trade.closed_at).toLocaleString()}</p><p className="text-muted-foreground">{trade.reason.replaceAll("_", " ")} · fees {money(trade.fees)} USDT</p></div>
                  <p className={trade.net_pnl >= 0 ? "num text-profit" : "num text-loss"}>{trade.net_pnl >= 0 ? "+" : ""}{money(trade.net_pnl)} USDT</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">This is a paper-only server simulator. It reads only public TheTrueTrade order books and never submits, cancels, or modifies exchange orders. Cloud demo history is stored in D1. Cloudflare Cron runs on a schedule, not as a 24/7 process; a delayed or failed invocation can delay the next demo decision. Strategy thresholds are experimental and have no proven profitability.</p>
      </div>
    </Panel>
  );
}
