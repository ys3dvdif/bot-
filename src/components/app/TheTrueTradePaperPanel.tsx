import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Pause, Play, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/Panel";
import { getTheTrueTradeMarkets, getTheTrueTradeOrderBook } from "@/lib/trading.functions";
import { analyzeTheTrueTradeOrderBook } from "@/lib/trading/orderbook-intelligence";
import {
  applyTheTrueTradePaperSnapshot, closeTheTrueTradePaperPosition, createTheTrueTradePaperState, paperUnrealizedPnl,
  type TheTrueTradePaperState,
} from "@/lib/trading/thetruetrade-paper";

const STORAGE_KEY = "thetruetrade-demo-paper-v1";
const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
const stamp = (n: number | null) => n == null ? "—" : new Date(n).toLocaleTimeString();

export function TheTrueTradePaperPanel() {
  const fetchMarkets = useServerFn(getTheTrueTradeMarkets);
  const fetchBook = useServerFn(getTheTrueTradeOrderBook);
  const [paper, setPaper] = useState<TheTrueTradePaperState>(() => createTheTrueTradePaperState());
  const [loaded, setLoaded] = useState(false);
  const processedAt = useRef<number | null>(null);

  const marketsQuery = useQuery({
    queryKey: ["thetruetrade-paper-markets"],
    queryFn: () => fetchMarkets(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const markets = marketsQuery.data?.ok ? marketsQuery.data.markets : [];
  const selected = markets.find((market) => market.tickerId === paper.symbol.replace("/", "") + "-PERP") ??
    markets.find((market) => market.tickerId === paper.symbol) ?? null;
  const tickerId = selected?.tickerId ?? (paper.symbol.replace("/", "") + "-PERP");

  const bookQuery = useQuery({
    queryKey: ["thetruetrade-paper-book", tickerId],
    queryFn: () => fetchBook({ data: { tickerId } }),
    enabled: Boolean(tickerId),
    refetchInterval: paper.running ? 5_000 : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const book = bookQuery.data?.ok ? bookQuery.data.book : null;
  const intelligence = useMemo(() => book ? analyzeTheTrueTradeOrderBook(book) : null, [book]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<TheTrueTradePaperState>;
        if (saved && typeof saved.balance === "number" && Array.isArray(saved.trades)) {
          setPaper({ ...createTheTrueTradePaperState(), ...saved, running: false });
        }
      }
    } catch { /* ignore corrupt local demo state */ }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...paper, running: false }));
  }, [loaded, paper]);

  useEffect(() => {
    if (!paper.running || !book || !intelligence || !Number.isSafeInteger(book.timestamp)) return;
    if (processedAt.current === book.timestamp) return;
    processedAt.current = book.timestamp;
    setPaper((current) => applyTheTrueTradePaperSnapshot(current, intelligence, book.timestamp, Date.now()));
  }, [paper.running, book, intelligence]);

  useEffect(() => {
    if (markets.length === 0 || selected) return;
    const preferred = markets.find((market) => market.tickerId === "BTCUSDT-PERP") ?? markets[0];
    if (preferred) {
      const symbol = preferred.baseCurrency + "/" + preferred.quoteCurrency;
      setPaper((current) => ({ ...current, symbol, consecutivePressure: null, consecutiveCount: 0, lastSnapshotAt: null }));
    }
  }, [markets, selected]);

  const unrealized = paper.position && intelligence ? paperUnrealizedPnl(paper.position, intelligence) : null;
  const equity = paper.balance + (unrealized ?? 0);
  const winCount = paper.trades.filter((trade) => trade.netPnl > 0).length;
  const canStart = Boolean(book && intelligence?.quality === "fresh" && book.timestamp <= Date.now() && Date.now() - book.timestamp <= 30_000);

  const chooseMarket = (value: string) => {
    const market = markets.find((item) => item.tickerId === value);
    if (!market) return;
    setPaper((current) => ({
      ...current, symbol: market.baseCurrency + "/" + market.quoteCurrency,
      consecutivePressure: null, consecutiveCount: 0, lastSnapshotAt: null,
      lastMessage: "Market changed. Waiting for a new fresh order-book snapshot.",
    }));
    processedAt.current = null;
  };

  return (
    <Panel title="TheTrueTrade · automatic demo trading" action={<Badge variant="outline">No real orders</Badge>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Demo contract" value={selected?.tickerId ?? ""} onChange={(event) => chooseMarket(event.target.value)}
            disabled={paper.running || Boolean(paper.position)} className="min-w-48 rounded-md border border-input bg-background px-3 py-2 text-sm">
            {markets.length === 0 && <option value="">Loading contracts…</option>}
            {markets.map((market) => <option key={market.tickerId} value={market.tickerId}>{market.baseCurrency}/{market.quoteCurrency}</option>)}
          </select>
          <Button onClick={() => setPaper((current) => {
            if (!current.running) return { ...current, running: true, lastMessage: "Demo engine started; monitoring fresh TheTrueTrade order-book snapshots." };
            const closed = current.position && intelligence
              ? closeTheTrueTradePaperPosition(current, intelligence, Date.now())
              : current;
            return { ...closed, running: false, lastMessage: current.position ? closed.lastMessage : "Demo engine stopped." };
          })}
            disabled={(!paper.running && !canStart) || Boolean(marketsQuery.isLoading) || (paper.running && Boolean(paper.position) && intelligence?.quality !== "fresh")}>
            {paper.running ? <><Pause className="mr-2 h-4 w-4" />{paper.position ? "Close & stop demo" : "Stop demo"}</> : <><Play className="mr-2 h-4 w-4" />Start demo</>}
          </Button>
          <Button variant="outline" size="icon" onClick={() => { void marketsQuery.refetch(); void bookQuery.refetch(); }} aria-label="Refresh TheTrueTrade data">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Badge variant={paper.running ? "default" : "secondary"}>{paper.running ? "Running · 5s polling" : "Stopped"}</Badge>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Demo equity</p><p className="num text-lg font-semibold">{money(equity)} USDT</p></div>
          <div><p className="text-xs text-muted-foreground">Demo balance</p><p className="num text-lg font-semibold">{money(paper.balance)} USDT</p></div>
          <div><p className="text-xs text-muted-foreground">Closed trades</p><p className="num text-lg font-semibold">{paper.trades.length}</p></div>
          <div><p className="text-xs text-muted-foreground">Win rate</p><p className="num text-lg font-semibold">{paper.trades.length ? (winCount / paper.trades.length * 100).toFixed(1) + "%" : "—"}</p></div>
        </div>

        <div className="rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Live public order-book feed · {paper.symbol}</p>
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
          <p className="mt-2 text-xs text-muted-foreground">Exchange snapshot: {stamp(book?.timestamp ?? null)} · updated every 5 seconds while running. The engine blocks stale data and spreads above 15 bps.</p>
        </div>

        <div className="rounded-md bg-muted/40 p-3 text-sm">
          <div className="flex items-center gap-2"><Activity className="h-4 w-4" /><span className="font-medium">Engine decision</span></div>
          <p className="mt-1 text-muted-foreground">{paper.lastMessage}</p>
          <p className="mt-1 text-xs text-muted-foreground">Entry rule: 3 consecutive fresh order-book pressure snapshots. Fixed demo notional: 100 USDT; stop 0.4%; target 0.6%; estimated taker fee 0.05% per side; no leverage.</p>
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
          <p className="mb-2 text-sm font-medium">Recent demo trade history</p>
          {paper.trades.length === 0 ? <p className="text-xs text-muted-foreground">No demo trades closed yet.</p> : (
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {paper.trades.slice(0, 12).map((trade) => (
                <div key={trade.id} className="grid grid-cols-[1fr_auto] gap-2 border-b border-border/60 pb-2 text-xs">
                  <div><p className="font-medium">{trade.side.toUpperCase()} · {new Date(trade.closedAt).toLocaleString()}</p><p className="text-muted-foreground">{trade.reason.replaceAll("_", " ")} · fees {money(trade.fees)} USDT</p></div>
                  <p className={trade.netPnl >= 0 ? "num text-profit" : "num text-loss"}>{trade.netPnl >= 0 ? "+" : ""}{money(trade.netPnl)} USDT</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">This is a browser-local demo simulator, not a funded account. It uses only public TheTrueTrade order-book snapshots and never submits, cancels, or modifies exchange orders. Strategy thresholds are experimental and have not been proven profitable. Closing the browser pauses polling; demo history is saved in this browser only.</p>
      </div>
    </Panel>
  );
}
