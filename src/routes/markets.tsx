import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Activity, RefreshCw, RadioTower } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, RiskNotice } from "@/components/app/Panel";
import { getTheTrueTradeMarkets, getTheTrueTradeOrderBook, getPreferredMarketQuote, researchTheTrueTradeMarketsFn } from "@/lib/trading.functions";
import { analyzeTheTrueTradeOrderBook } from "@/lib/trading/orderbook-intelligence";
import { analyzeOrderBookPressureStability } from "@/lib/trading/orderbook-stability";
import { summarizeTheTrueTradeMarketBreadth } from "@/lib/trading/orderbook-market-breadth";
import { appendTheTrueTradeBreadthObservation, compareTheTrueTradeBreadthObservations, createTheTrueTradeBreadthObservation, parseTheTrueTradeBreadthHistory, serializeTheTrueTradeBreadthHistory, THE_TRUETRADE_BREADTH_HISTORY_KEY, type TheTrueTradeBreadthObservation } from "@/lib/trading/orderbook-market-breadth-history";
import { summarizeTheTrueTradeBreadthHistoryQuality } from "@/lib/trading/orderbook-market-breadth-history-quality";
import { ORDER_BOOK_HISTORY_KEY, appendOrderBookObservation, createOrderBookObservation, evaluateOrderBookForwardOutcomes, evaluateOrderBookNonOverlappingForwardOutcomes, evaluateOrderBookTemporalHoldoutForwardOutcomes, getOrderBookEvidenceLevel, parseOrderBookHistory, serializeOrderBookHistory, summarizeOrderBookRequestHealth, summarizeOrderBookSamplingCoverage, summarizeOrderBookSnapshotQuality, type OrderBookObservation, type OrderBookQualityEvent, type OrderBookRequestEvent } from "@/lib/trading/orderbook-research";

export const Route = createFileRoute("/markets")({
  head: () => ({
    meta: [
      { title: "Live Markets — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Read-only TheTrueTrade perpetual market data." },
    ],
  }),
  component: MarketsPage,
});

const price = (value: number | null) =>
  value == null ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(value);

function MarketsPage() {
  const fetchMarkets = useServerFn(getTheTrueTradeMarkets);
  const fetchBook = useServerFn(getTheTrueTradeOrderBook);
  const fetchPreferredQuote = useServerFn(getPreferredMarketQuote);
  const researchMarkets = useServerFn(researchTheTrueTradeMarketsFn);
  const [scanTickers, setScanTickers] = useState<string[]>([]);
  const researchQuery = useQuery({
    queryKey: ["thetruetrade-market-research", scanTickers],
    queryFn: () => researchMarkets({ data: { tickerIds: scanTickers } }),
    enabled: false,
    retry: 0,
  });
  const [selected, setSelected] = useState("");
  const [quoteSide, setQuoteSide] = useState<"buy" | "sell">("buy");
  const [orderBookHistory, setOrderBookHistory] = useState<OrderBookObservation[]>([]);
  const [qualityEvents, setQualityEvents] = useState<OrderBookQualityEvent[]>([]);
  const [requestEvents, setRequestEvents] = useState<OrderBookRequestEvent[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [breadthHistory, setBreadthHistory] = useState<TheTrueTradeBreadthObservation[]>([]);
  const [breadthHistoryLoaded, setBreadthHistoryLoaded] = useState(false);
  const marketsQuery = useQuery({
    queryKey: ["thetruetrade-markets"],
    queryFn: () => fetchMarkets(),
    refetchInterval: 30_000,
    retry: 1,
  });
  const preferredSymbol = selected ? selected.replace("-PERP", "").replace(/(USDT|USDC|USD)$/, "/$1") : "";
  const preferredQuery = useQuery({
    queryKey: ["preferred-market-quote", preferredSymbol, quoteSide],
    queryFn: () => fetchPreferredQuote({ data: { symbol: preferredSymbol, side: quoteSide } }),
    enabled: Boolean(preferredSymbol),
    refetchInterval: 15_000,
    staleTime: 8_000,
    retry: 1,
  });
  const bookQuery = useQuery({
    queryKey: ["thetruetrade-orderbook", selected],
    queryFn: async () => {
      const requestedAt = Date.now();
      try {
        const result = await fetchBook({ data: { tickerId: selected } });
        setRequestEvents((current) => [...current, {
          tickerId: selected,
          timestamp: requestedAt,
          outcome: result.ok ? "success" : "failure",
          latencyMs: Math.max(0, Date.now() - requestedAt),
        }].slice(-5_000));
        return result;
      } catch (error) {
        setRequestEvents((current) => [...current, {
          tickerId: selected,
          timestamp: requestedAt,
          outcome: "failure",
          latencyMs: Math.max(0, Date.now() - requestedAt),
        }].slice(-5_000));
        throw error;
      }
    },
    enabled: Boolean(selected),
    refetchInterval: 10_000,
    retry: 1,
  });
  const markets = marketsQuery.data?.ok ? marketsQuery.data.markets : [];
  const marketBreadth = researchQuery.data?.observations
    ? summarizeTheTrueTradeMarketBreadth(researchQuery.data.observations)
    : null;
  const breadthComparison = breadthHistory.length >= 2
    ? compareTheTrueTradeBreadthObservations(breadthHistory[breadthHistory.length - 1]!, breadthHistory[breadthHistory.length - 2]!)
    : null;
  const breadthHistoryQuality = summarizeTheTrueTradeBreadthHistoryQuality(breadthHistory);
  const latestBook = bookQuery.data?.ok ? bookQuery.data.book : null;
  const selectedHistory = selected ? orderBookHistory.filter((item) => item.tickerId === selected) : [];
  const forwardMetrics = selected ? evaluateOrderBookForwardOutcomes(orderBookHistory, selected) : [];
  const nonOverlappingMetrics = selected ? evaluateOrderBookNonOverlappingForwardOutcomes(orderBookHistory, selected) : [];
  const temporalHoldout = selected ? evaluateOrderBookTemporalHoldoutForwardOutcomes(orderBookHistory, selected) : null;
  const pressureStability = selected ? analyzeOrderBookPressureStability(orderBookHistory, selected) : null;
  const samplingCoverage = selected ? summarizeOrderBookSamplingCoverage(orderBookHistory, selected) : null;
  const samplingQuality = selected ? summarizeOrderBookSnapshotQuality(qualityEvents, selected) : null;
  const requestHealth = selected ? summarizeOrderBookRequestHealth(requestEvents, selected) : null;

  useEffect(() => {
    try {
      setOrderBookHistory(parseOrderBookHistory(window.localStorage.getItem(ORDER_BOOK_HISTORY_KEY)));
    } catch {
      // Browser privacy settings can make local storage unavailable.
    } finally {
      setHistoryLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!historyLoaded) return;
    try {
      window.localStorage.setItem(ORDER_BOOK_HISTORY_KEY, serializeOrderBookHistory(orderBookHistory));
    } catch {
      // Local research memory is optional; market data display must keep working if storage is unavailable.
    }
  }, [historyLoaded, orderBookHistory]);

  useEffect(() => {
    try {
      setBreadthHistory(parseTheTrueTradeBreadthHistory(window.localStorage.getItem(THE_TRUETRADE_BREADTH_HISTORY_KEY)));
    } catch {
      // Browser storage is optional; current research remains available.
    } finally {
      setBreadthHistoryLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!breadthHistoryLoaded) return;
    try {
      window.localStorage.setItem(THE_TRUETRADE_BREADTH_HISTORY_KEY, serializeTheTrueTradeBreadthHistory(breadthHistory));
    } catch {
      // Cross-market history is best-effort local research memory.
    }
  }, [breadthHistoryLoaded, breadthHistory]);

  useEffect(() => {
    if (!breadthHistoryLoaded || !researchQuery.data?.observations || !marketBreadth) return;
    const observation = createTheTrueTradeBreadthObservation(marketBreadth, researchQuery.data.fetchedAt);
    if (observation) {
      setBreadthHistory((current) => appendTheTrueTradeBreadthObservation(current, observation));
    }
  }, [breadthHistoryLoaded, researchQuery.data]);

  useEffect(() => {
    if (!historyLoaded || !selected || !latestBook) return;
    const intelligence = analyzeTheTrueTradeOrderBook(latestBook);
    const observation = createOrderBookObservation(selected, intelligence, latestBook.timestamp);
    if (observation) {
      setOrderBookHistory((current) => appendOrderBookObservation(current, observation));
    }
  }, [historyLoaded, latestBook, selected]);

  useEffect(() => {
    if (!selected || !latestBook) return;
    const intelligence = analyzeTheTrueTradeOrderBook(latestBook);
    const quality: OrderBookQualityEvent["quality"] = intelligence.quality === "stale"
      ? "stale"
      : intelligence.quality === "invalid"
        ? "invalid"
        : intelligence.pressure === "insufficient_depth"
          ? "insufficient_depth"
          : "usable";
    setQualityEvents((current) => current.some((event) =>
      event.tickerId === selected && event.timestamp === latestBook.timestamp
    ) ? current : [...current, { tickerId: selected, timestamp: latestBook.timestamp, quality }].slice(-5_000));
  }, [latestBook, selected]);

  return (
    <div className="space-y-4">
      <Panel title="TheTrueTrade · Live Market Data">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RadioTower className="h-4 w-4" />
            Public API · Read only · No order permissions
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline">{marketsQuery.isFetching ? "Updating" : "Snapshot"}</Badge>
            <Button size="sm" variant="outline" onClick={() => void marketsQuery.refetch()} disabled={marketsQuery.isFetching}>
              <RefreshCw className="mr-2 h-4 w-4" /> Refresh
            </Button>
          </div>
        </div>
        {marketsQuery.isLoading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading public perpetual markets…</p>
        ) : marketsQuery.data?.ok === false ? (
          <p className="py-6 text-sm text-destructive">{marketsQuery.data.error}. No simulated prices are substituted.</p>
        ) : markets.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No active contracts were returned by TheTrueTrade.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1160px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-3 pr-4">Contract</th><th className="py-3 pr-4 text-right">Last traded</th>
                  <th className="py-3 pr-4 text-right">Bid</th><th className="py-3 pr-4 text-right">Ask</th>
                  <th className="py-3 pr-4 text-right">24h high</th><th className="py-3 pr-4 text-right">24h low</th>
                  <th className="py-3 pr-4 text-right">Index</th><th className="py-3 pr-4 text-right">Open interest USD</th>
                  <th className="py-3 pr-4 text-right">Funding</th><th className="py-3 pr-4 text-right">Next funding</th><th className="py-3 pr-4 text-right">Funding time</th>
                  <th className="py-3 pr-4 text-right">Contract type</th><th className="py-3 pr-4 text-right">Product type</th><th className="py-3 text-right">Price currency</th>
                </tr>
              </thead>
              <tbody>
                {markets.map((market) => (
                  <tr key={market.tickerId} className="border-b border-border/60">
                    <td className="py-3 pr-4 font-medium">
                      <button className="text-primary hover:underline" onClick={() => setSelected(market.tickerId)}>{market.tickerId}</button>
                    </td>
                    <td className="num py-3 pr-4 text-right">{price(market.lastPrice)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.bid)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.ask)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.high)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.low)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.indexPrice)}</td>
                    <td className="num py-3 pr-4 text-right">{price(market.openInterestUsd)}</td>
                    <td className="num py-3 pr-4 text-right">{market.fundingRate == null ? "—" : `${(market.fundingRate * 100).toFixed(4)}%`}</td>
                    <td className="num py-3 pr-4 text-right">{market.nextFundingRate == null ? "—" : `${(market.nextFundingRate * 100).toFixed(4)}%`}</td>
                    <td className="num py-3 pr-4 text-right">{market.nextFundingAt == null ? "—" : new Date(market.nextFundingAt).toLocaleTimeString()}</td>
                    <td className="py-3 pr-4 text-right">{market.contractType ?? "—"}</td>
                    <td className="py-3 pr-4 text-right">{market.productType ?? "—"}</td>
                    <td className="py-3 text-right">{market.contractPriceCurrency ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {marketsQuery.data?.ok && (
          <p className="mt-3 text-xs text-muted-foreground">
            Source: TheTrueTrade public contracts feed · Fetched at {new Date(marketsQuery.data.fetchedAt).toLocaleTimeString()}
          </p>
        )}
      </Panel>

      <Panel title="TheTrueTrade · Multi-Market Order-Book Research">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Select up to 8 active perpetual contracts. Each market is fetched independently from the public TheTrueTrade order-book feed.</p>
            <Button size="sm" onClick={() => void researchQuery.refetch()} disabled={scanTickers.length === 0 || researchQuery.isFetching}>
              <Activity className="mr-2 h-4 w-4" />{researchQuery.isFetching ? "Scanning…" : "Scan selected markets"}
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {markets.map((market) => {
              const checked = scanTickers.includes(market.tickerId);
              return (
                <label key={market.tickerId} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && scanTickers.length >= 8}
                    onChange={(event) => setScanTickers((current) =>
                      event.target.checked
                        ? [...current, market.tickerId].slice(0, 8)
                        : current.filter((ticker) => ticker !== market.tickerId)
                    )}
                  />
                  <span className="font-medium">{market.tickerId}</span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{scanTickers.length}/8 selected · No candles are fabricated and no orders are sent.</p>
          {researchQuery.isFetching && <p className="text-sm text-muted-foreground">Fetching independent order-book snapshots…</p>}
          {researchQuery.data?.observations && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="py-2 pr-3">Contract</th><th className="py-2 pr-3">Quality</th>
                    <th className="py-2 pr-3">Depth pressure</th><th className="py-2 pr-3 text-right">Age</th>
                    <th className="py-2 pr-3 text-right">Mid price</th><th className="py-2 pr-3 text-right">Imbalance</th>
                    <th className="py-2 pr-3 text-right">Spread</th><th className="py-2 pr-3 text-right">Microprice edge</th>
                    <th className="py-2 pr-3 text-right">Bid notional</th><th className="py-2 pr-3 text-right">Ask notional</th>
                    <th className="py-2 text-right">Depth levels</th>
                  </tr>
                </thead>
                <tbody>
                  {researchQuery.data.observations.map((row) => (
                    <tr key={row.tickerId} className="border-b border-border/60">
                      <td className="py-2 pr-3 font-medium">{row.tickerId}</td>
                      <td className="py-2 pr-3">{row.quality}</td>
                      <td className="py-2 pr-3">{row.pressure.replaceAll("_", " ")}</td>
                      <td className="num py-2 pr-3 text-right">{row.ageMs == null ? "—" : (row.ageMs / 1000).toFixed(1) + " s"}</td>
                      <td className="num py-2 pr-3 text-right">{row.midPrice == null ? "—" : price(row.midPrice)}</td>
                      <td className="num py-2 pr-3 text-right">{row.imbalance == null ? "—" : (row.imbalance * 100).toFixed(1) + "%"}</td>
                      <td className="num py-2 pr-3 text-right">{row.spreadBps == null ? "—" : row.spreadBps.toFixed(2) + " bps"}</td>
                      <td className="num py-2 pr-3 text-right">{row.micropriceEdgeBps == null ? "—" : row.micropriceEdgeBps.toFixed(2) + " bps"}</td>
                      <td className="num py-2 pr-3 text-right">{row.bidNotional == null ? "—" : price(row.bidNotional)}</td>
                      <td className="num py-2 pr-3 text-right">{row.askNotional == null ? "—" : price(row.askNotional)}</td>
                      <td className="num py-2 text-right">{row.depthLevels}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {researchQuery.data.observations.map((row) => (
                <p key={row.tickerId + "-explanation"} className="mt-1 text-xs text-muted-foreground">{row.tickerId}: {row.explanation}</p>
              ))}
              <p className="mt-3 text-xs text-muted-foreground">Fetched {new Date(researchQuery.data.fetchedAt).toLocaleTimeString()} · {researchQuery.data.interpretation}</p>
              {marketBreadth && (
                <div className="mt-4 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Cross-market breadth · descriptive summary</h3>
                    <Badge variant="outline">{marketBreadth.freshMarkets}/{marketBreadth.requestedMarkets} fresh markets</Badge>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div><p className="text-xs text-muted-foreground">Buy-pressure share</p><p className="num text-sm font-semibold">{marketBreadth.buyPressurePct == null ? "—" : marketBreadth.buyPressurePct.toFixed(1) + "%"}</p><p className="text-xs text-muted-foreground">{marketBreadth.pressureCounts.buy_pressure} markets</p></div>
                    <div><p className="text-xs text-muted-foreground">Sell-pressure share</p><p className="num text-sm font-semibold">{marketBreadth.sellPressurePct == null ? "—" : marketBreadth.sellPressurePct.toFixed(1) + "%"}</p><p className="text-xs text-muted-foreground">{marketBreadth.pressureCounts.sell_pressure} markets</p></div>
                    <div><p className="text-xs text-muted-foreground">Balanced share</p><p className="num text-sm font-semibold">{marketBreadth.balancedPct == null ? "—" : marketBreadth.balancedPct.toFixed(1) + "%"}</p><p className="text-xs text-muted-foreground">{marketBreadth.pressureCounts.balanced} markets</p></div>
                    <div><p className="text-xs text-muted-foreground">Excluded markets</p><p className="num text-sm font-semibold">{marketBreadth.excludedMarkets}</p><p className="text-xs text-muted-foreground">Stale, invalid or shallow</p></div>
                    <div><p className="text-xs text-muted-foreground">Median spread</p><p className="num text-sm font-semibold">{marketBreadth.medianSpreadBps == null ? "—" : marketBreadth.medianSpreadBps.toFixed(2) + " bps"}</p></div>
                    <div><p className="text-xs text-muted-foreground">Median absolute imbalance</p><p className="num text-sm font-semibold">{marketBreadth.medianAbsImbalancePct == null ? "—" : marketBreadth.medianAbsImbalancePct.toFixed(1) + "%"}</p></div>
                    <div><p className="text-xs text-muted-foreground">Median microprice edge</p><p className="num text-sm font-semibold">{marketBreadth.medianMicropriceEdgeBps == null ? "—" : marketBreadth.medianMicropriceEdgeBps.toFixed(2) + " bps"}</p></div>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">Only fresh, usable snapshots contribute to percentages and medians. This cross-market breadth is descriptive context—not a prediction, calibrated probability, trade signal, or execution instruction.</p>
                  <div className="mt-4 border-t border-border pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold">Cross-market breadth history · this browser</h4>
                      <span className="text-xs text-muted-foreground">{breadthHistory.length} saved scans · latest 6 shown</span>
                    </div>
                    {breadthComparison && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Change since previous scan ({Math.max(1, Math.round(breadthComparison.elapsedMs / 60_000))} min): fresh markets {breadthComparison.freshMarketsDelta > 0 ? "+" : ""}{breadthComparison.freshMarketsDelta} · buy share {breadthComparison.buyPressureDeltaPct == null ? "—" : (breadthComparison.buyPressureDeltaPct > 0 ? "+" : "") + breadthComparison.buyPressureDeltaPct.toFixed(1) + " pp"} · sell share {breadthComparison.sellPressureDeltaPct == null ? "—" : (breadthComparison.sellPressureDeltaPct > 0 ? "+" : "") + breadthComparison.sellPressureDeltaPct.toFixed(1) + " pp"} · median spread {breadthComparison.medianSpreadDeltaBps == null ? "—" : (breadthComparison.medianSpreadDeltaBps > 0 ? "+" : "") + breadthComparison.medianSpreadDeltaBps.toFixed(2) + " bps"}
                      </p>
                    )}
                    <div className="mt-3 rounded-md bg-muted/30 p-3">
                      <h5 className="text-xs font-semibold">Scan history quality · descriptive data-quality measures</h5>
                      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div><p className="text-xs text-muted-foreground">Saved scans</p><p className="num text-sm font-semibold">{breadthHistoryQuality.scans}</p></div>
                        <div><p className="text-xs text-muted-foreground">Fresh-market coverage</p><p className="num text-sm font-semibold">{breadthHistoryQuality.freshMarketCoveragePct == null ? "—" : breadthHistoryQuality.freshMarketCoveragePct.toFixed(1) + "%"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Connected scan intervals</p><p className="num text-sm font-semibold">{breadthHistoryQuality.connectedTransitionPct == null ? "—" : breadthHistoryQuality.connectedTransitionPct.toFixed(1) + "%"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Median scan interval</p><p className="num text-sm font-semibold">{breadthHistoryQuality.medianScanIntervalMs == null ? "—" : (breadthHistoryQuality.medianScanIntervalMs / 1000).toFixed(1) + " s"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Maximum scan gap</p><p className="num text-sm font-semibold">{breadthHistoryQuality.maximumScanGapMs == null ? "—" : (breadthHistoryQuality.maximumScanGapMs / 1000).toFixed(1) + " s"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Long gaps (&gt;90s)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.longGapCount}</p></div>
                        <div><p className="text-xs text-muted-foreground">Buy-share variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.buyPressureStdDevPct == null ? "—" : breadthHistoryQuality.buyPressureStdDevPct.toFixed(2) + " pp"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Sell-share variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.sellPressureStdDevPct == null ? "—" : breadthHistoryQuality.sellPressureStdDevPct.toFixed(2) + " pp"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Balanced-share variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.balancedStdDevPct == null ? "—" : breadthHistoryQuality.balancedStdDevPct.toFixed(2) + " pp"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Median-spread variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.medianSpreadStdDevBps == null ? "—" : breadthHistoryQuality.medianSpreadStdDevBps.toFixed(2) + " bps"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Imbalance variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.medianAbsImbalanceStdDevPct == null ? "—" : breadthHistoryQuality.medianAbsImbalanceStdDevPct.toFixed(2) + " pp"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Microprice-edge variability (σ)</p><p className="num text-sm font-semibold">{breadthHistoryQuality.medianMicropriceEdgeStdDevBps == null ? "—" : breadthHistoryQuality.medianMicropriceEdgeStdDevBps.toFixed(2) + " bps"}</p></div>
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">These metrics describe saved manual scans, sampling gaps, market coverage, and variation between observations. They do not measure predictive accuracy, profitability, or trading performance. Missing or insufficient measurements remain unavailable (—).</p>
                    </div>
                    {breadthHistory.length > 0 ? (
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full min-w-[620px] text-xs">
                          <thead className="text-left text-muted-foreground">
                            <tr className="border-b border-border">
                              <th className="py-2 pr-3">Scan time</th>
                              <th className="py-2 pr-3 text-right">Fresh</th>
                              <th className="py-2 pr-3 text-right">Buy share</th>
                              <th className="py-2 pr-3 text-right">Sell share</th>
                              <th className="py-2 pr-3 text-right">Balanced</th>
                              <th className="py-2 text-right">Median spread</th>
                            </tr>
                          </thead>
                          <tbody>
                            {breadthHistory.slice(-6).reverse().map((item) => (
                              <tr key={item.timestamp} className="border-b border-border/60">
                                <td className="py-2 pr-3">{new Date(item.timestamp).toLocaleString()}</td>
                                <td className="num py-2 pr-3 text-right">{item.freshMarkets}/{item.requestedMarkets}</td>
                                <td className="num py-2 pr-3 text-right">{item.buyPressurePct == null ? "—" : item.buyPressurePct.toFixed(1) + "%"}</td>
                                <td className="num py-2 pr-3 text-right">{item.sellPressurePct == null ? "—" : item.sellPressurePct.toFixed(1) + "%"}</td>
                                <td className="num py-2 pr-3 text-right">{item.balancedPct == null ? "—" : item.balancedPct.toFixed(1) + "%"}</td>
                                <td className="num py-2 text-right">{item.medianSpreadBps == null ? "—" : item.medianSpreadBps.toFixed(2) + " bps"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">No prior scans saved yet. Each successful scan will add one timestamped observation.</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">History is stored only in this browser, capped at 500 scans, and records manual scan results. It is not exchange-wide data or continuous monitoring; gaps between scans are not interpolated.</p>
                  </div>
                </div>
              )}
            </div>
          )}
          {researchQuery.isError && <p role="alert" className="text-sm text-destructive">Multi-market research request failed. Refresh the market list and try again.</p>}
        </div>
      </Panel>

      <Panel title="TheTrueTrade · Contract Risk Limits">
        <div className="space-y-2 text-sm">
          <p>
            TheTrueTrade documents contract-specific risk tiers with position-value bands, maximum leverage, and maintenance-margin rates.
            These limits are not included in the currently documented public contracts/order-book API response, so this dashboard does not invent or substitute values.
          </p>
          <div className="grid gap-2 rounded-md border border-border bg-muted/20 p-3 sm:grid-cols-3">
            <div><p className="text-xs text-muted-foreground">Maximum leverage</p><p className="font-semibold">Not exposed by public API</p></div>
            <div><p className="text-xs text-muted-foreground">Maintenance-margin tiers</p><p className="font-semibold">Not exposed by public API</p></div>
            <div><p className="text-xs text-muted-foreground">Risk-limit position bands</p><p className="font-semibold">Not exposed by public API</p></div>
          </div>
          <p className="text-xs text-muted-foreground">
            Until TheTrueTrade publishes an authenticated or public endpoint for these values, use its official contract details page as the source of truth.
            Binance leverage brackets are never treated as TheTrueTrade rules.
          </p>
          <a className="text-sm text-primary underline underline-offset-4" href="https://www.thetruetrade.io/ar/web3/docs/contract-specifications" target="_blank" rel="noreferrer">
            TheTrueTrade official Contract Specifications and Risk Limit guide
          </a>
        </div>
      </Panel>

      {selected && (
        <Panel title={`TheTrueTrade Best Top-of-Book · ${selected}`}>
          <div className="mb-3 flex gap-2">
            <Button size="sm" variant={quoteSide === "buy" ? "default" : "outline"} onClick={() => setQuoteSide("buy")}>Buy · TheTrueTrade asks</Button>
            <Button size="sm" variant={quoteSide === "sell" ? "default" : "outline"} onClick={() => setQuoteSide("sell")}>Sell · TheTrueTrade bids</Button>
          </div>
          {preferredQuery.isLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading TheTrueTrade order book quote…</p>
          ) : preferredQuery.data?.ok === false ? (
            <p className="py-4 text-sm text-destructive">{preferredQuery.data.error}</p>
          ) : preferredQuery.data?.ok ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div><p className="text-xs text-muted-foreground">{quoteSide === "buy" ? "Lowest ask" : "Highest bid"}</p><p className="num text-lg font-semibold">{price(preferredQuery.data.quote.price)}</p></div>
              <div><p className="text-xs text-muted-foreground">Quantity at best price</p><p className="num text-sm font-semibold">{price(preferredQuery.data.quote.availableAmountAtBestPrice)}</p></div>
              <div><p className="text-xs text-muted-foreground">Quote age</p><p className="num text-sm font-semibold">{preferredQuery.data.quote.ageMs} ms</p></div>
              <div><p className="text-xs text-muted-foreground">Selected source</p><p className="text-sm font-semibold">{preferredQuery.data.quote.source}</p></div>
              <div><p className="text-xs text-muted-foreground">Fetched at</p><p className="text-sm">{new Date(preferredQuery.data.quote.fetchedAt).toLocaleTimeString()}</p></div>
              <div><p className="text-xs text-muted-foreground">Selection</p><p className="text-xs">{preferredQuery.data.quote.selectionRule === "thetruetrade_orderbook_best_level" ? "TheTrueTrade order-book best level" : "—"}</p></div>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">Source: TheTrueTrade public order book only. Buy uses the lowest ask; sell uses the highest bid. This is a top-of-book reference, not an execution guarantee; fees, slippage, and available depth beyond the displayed levels still matter. Quote is rejected if its exchange timestamp is older than 30 seconds. Read-only; no orders are sent.</p>
        </Panel>
      )}

      {selected && (
        <Panel title={`Order Book · ${selected}`}>
          {bookQuery.isLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading order book…</p>
          ) : bookQuery.data?.ok === false ? (
            <p className="py-4 text-sm text-destructive">{bookQuery.data.error}</p>
          ) : bookQuery.data?.ok ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div><p className="text-xs text-muted-foreground">Best bid</p><p className="num text-lg font-semibold text-profit">{price(Math.max(...bookQuery.data.book.bids.map((x) => x.price)))}</p></div>
                <div><p className="text-xs text-muted-foreground">Spread</p><p className="num text-lg font-semibold">{price(bookQuery.data.book.spread)} <span className="text-xs text-muted-foreground">({bookQuery.data.book.spreadPct.toFixed(4)}%)</span></p></div>
                <div><p className="text-xs text-muted-foreground">Best ask</p><p className="num text-lg font-semibold text-loss">{price(Math.min(...bookQuery.data.book.asks.map((x) => x.price)))}</p></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><h3 className="mb-2 text-xs font-semibold text-profit">Bids</h3>{bookQuery.data.book.bids.slice(0, 8).map((level, i) => <div key={i} className="flex justify-between border-b border-border/50 py-1 text-xs"><span className="num">{price(level.price)}</span><span className="num text-muted-foreground">{price(level.amount)}</span></div>)}</div>
                <div><h3 className="mb-2 text-xs font-semibold text-loss">Asks</h3>{bookQuery.data.book.asks.slice(0, 8).map((level, i) => <div key={i} className="flex justify-between border-b border-border/50 py-1 text-xs"><span className="num">{price(level.price)}</span><span className="num text-muted-foreground">{price(level.amount)}</span></div>)}</div>
              </div>
              <p className="text-xs text-muted-foreground">Order-book timestamp: {new Date(bookQuery.data.book.timestamp).toLocaleString()}</p>
              {(() => {
                const intelligence = analyzeTheTrueTradeOrderBook(bookQuery.data.book);
                return (
                  <div className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Order-book intelligence · read-only</h3>
                      <Badge variant="outline">{intelligence.quality === "fresh" ? "Fresh snapshot" : intelligence.quality === "stale" ? "Stale — blocked" : "Invalid — blocked"}</Badge>
                    </div>
                    {intelligence.quality === "fresh" ? (
                      <>
                        <p className="mt-2 text-sm font-semibold">
                          {intelligence.pressure === "buy_pressure" ? "Bid-side pressure" : intelligence.pressure === "sell_pressure" ? "Ask-side pressure" : "Balanced depth"}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">{intelligence.explanation}</p>
                        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <div><p className="text-xs text-muted-foreground">Depth imbalance</p><p className="num text-sm font-semibold">{(intelligence.imbalance! * 100).toFixed(1)}%</p></div>
                          <div><p className="text-xs text-muted-foreground">Spread</p><p className="num text-sm font-semibold">{intelligence.spreadBps!.toFixed(2)} bps</p></div>
                          <div><p className="text-xs text-muted-foreground">Microprice edge</p><p className="num text-sm font-semibold">{intelligence.micropriceEdgeBps!.toFixed(2)} bps</p></div>
                          <div><p className="text-xs text-muted-foreground">Depth levels</p><p className="num text-sm font-semibold">{intelligence.depthLevels}</p></div>
                          <div><p className="text-xs text-muted-foreground">Bid notional</p><p className="num text-sm font-semibold">{price(intelligence.bidNotional)}</p></div>
                          <div><p className="text-xs text-muted-foreground">Ask notional</p><p className="num text-sm font-semibold">{price(intelligence.askNotional)}</p></div>
                          <div><p className="text-xs text-muted-foreground">Bid top-3 concentration</p><p className="num text-sm font-semibold">{intelligence.bidTop3ConcentrationPct!.toFixed(1)}%</p></div>
                          <div><p className="text-xs text-muted-foreground">Ask top-3 concentration</p><p className="num text-sm font-semibold">{intelligence.askTop3ConcentrationPct!.toFixed(1)}%</p></div>
                        </div>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">{intelligence.explanation}. No pressure classification is produced.</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">Uses up to 10 price levels and a 30-second freshness limit. Depth imbalance and microprice are descriptive order-book context, not predictive probabilities, trade instructions, or substitutes for candle analysis and risk checks.</p>
                  </div>
                );
              })()}
              <div className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Observed pressure research · this browser</h3>
                  <span className="text-xs text-muted-foreground">{selectedHistory.length} saved snapshots</span>
                </div>
                {selectedHistory.length >= 2 ? (
                  <>
                  <div className="mt-3 space-y-2">
                    {forwardMetrics.map((metric) => (
                      <div key={metric.horizon + "-" + metric.pressure} className="grid grid-cols-2 gap-2 border-b border-border/60 pb-2 text-xs last:border-0 sm:grid-cols-5">
                        <span className="font-medium">{metric.pressure.replaceAll("_", " ")}</span>
                        <span className="text-muted-foreground">+{metric.horizon} snapshots</span>
                        <span className="text-muted-foreground">{metric.samples} outcomes · {metric.evidenceLevel === "early" ? "early sample" : metric.evidenceLevel === "developing" ? "developing sample" : "larger descriptive sample"}</span>
                        <span className="text-muted-foreground">{metric.averageForwardReturnPct == null ? "—" : metric.averageForwardReturnPct.toFixed(3) + "% avg return"}</span>
                        <span className="text-muted-foreground">{metric.directionalHitRatePct == null ? "—" : metric.directionalHitRatePct.toFixed(1) + "% directional hit rate"}</span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Chronological holdout · latest 30% of saved observations</h4>
                    {temporalHoldout && temporalHoldout.holdoutSnapshots >= 2 ? (
                      <>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Earlier history: {temporalHoldout.trainingSnapshots} snapshots · Holdout: {temporalHoldout.holdoutSnapshots} snapshots · Starts {new Date(temporalHoldout.holdoutStartTimestamp!).toLocaleString()}
                        </p>
                        <div className="mt-2 space-y-2">
                          {temporalHoldout.metrics.map((metric) => (
                            <div key={metric.horizon + "-" + metric.pressure} className="grid grid-cols-2 gap-2 border-b border-border/60 pb-2 text-xs last:border-0 sm:grid-cols-5">
                              <span className="font-medium">{metric.pressure.replaceAll("_", " ")}</span>
                              <span className="text-muted-foreground">+{metric.horizon} snapshots</span>
                              <span className="text-muted-foreground">{metric.samples} holdout outcomes</span>
                              <span className="text-muted-foreground">{metric.averageForwardReturnPct == null ? "—" : metric.averageForwardReturnPct.toFixed(3) + "% avg return"}</span>
                              <span className="text-muted-foreground">{metric.directionalHitRatePct == null ? "—" : metric.directionalHitRatePct.toFixed(1) + "% directional hit rate"}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">At least three unique saved snapshots are needed to form a chronological training/holdout split and evaluate a later outcome.</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">The oldest 70% defines the earlier period; metrics use only starting observations in the latest 30%, and forward windows cannot cross the split boundary. This is a small-sample, descriptive temporal check—not statistical proof, a strategy backtest, or a trading signal.</p>
                  </div>
                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Non-overlapping sensitivity check</h4>
                    <div className="mt-2 space-y-2">
                      {nonOverlappingMetrics.map((metric) => (
                        <div key={metric.horizon + "-" + metric.pressure} className="grid grid-cols-2 gap-2 border-b border-border/60 pb-2 text-xs last:border-0 sm:grid-cols-5">
                          <span className="font-medium">{metric.pressure.replaceAll("_", " ")}</span>
                          <span className="text-muted-foreground">+{metric.horizon} snapshots</span>
                          <span className="text-muted-foreground">{metric.samples} non-overlapping outcomes · {metric.evidenceLevel === "early" ? "early sample" : metric.evidenceLevel === "developing" ? "developing sample" : "larger descriptive sample"}</span>
                          <span className="text-muted-foreground">{metric.averageForwardReturnPct == null ? "—" : metric.averageForwardReturnPct.toFixed(3) + "% avg return"}</span>
                          <span className="text-muted-foreground">{metric.directionalHitRatePct == null ? "—" : metric.directionalHitRatePct.toFixed(1) + "% directional hit rate"}</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Greedy non-overlapping windows reduce reuse of future snapshots within each pressure/horizon group. Different pressure groups can still overlap; this is a sensitivity check, not proof of independent samples or predictive edge.</p>
                  </div>
                  </>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">Collecting snapshots. Forward outcomes appear after enough later observations are available.</p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">Snapshots are collected only while this contract is selected and the page remains open, and are stored locally in this browser (up to 5,000 across contracts). Forward returns compare each pressure observation with later snapshots of the same contract; long collection gaps are skipped. Evidence labels are based only on sample count (under 20, 20–49, or 50+); they are not statistical significance ratings. Horizons overlap, samples are correlated, and these descriptive statistics do not establish predictive edge or authorize trades.</p>
                {requestHealth && (
                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Order-book request health · current page session</h4>
                    <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div><p className="text-xs text-muted-foreground">Fetch attempts</p><p className="num text-sm font-semibold">{requestHealth.requests}</p></div>
                      <div><p className="text-xs text-muted-foreground">Successful</p><p className="num text-sm font-semibold">{requestHealth.succeeded}</p></div>
                      <div><p className="text-xs text-muted-foreground">Failed</p><p className="num text-sm font-semibold">{requestHealth.failed}</p></div>
                      <div><p className="text-xs text-muted-foreground">Failure rate</p><p className="num text-sm font-semibold">{requestHealth.failureRatePct == null ? "—" : requestHealth.failureRatePct.toFixed(1) + "%"}</p></div>
                      <div><p className="text-xs text-muted-foreground">Median latency</p><p className="num text-sm font-semibold">{requestHealth.medianLatencyMs == null ? "—" : requestHealth.medianLatencyMs.toFixed(0) + " ms"}</p></div>
                      <div><p className="text-xs text-muted-foreground">P95 latency</p><p className="num text-sm font-semibold">{requestHealth.p95LatencyMs == null ? "—" : requestHealth.p95LatencyMs.toFixed(0) + " ms"}</p></div>
                      <div><p className="text-xs text-muted-foreground">Maximum latency</p><p className="num text-sm font-semibold">{requestHealth.maxLatencyMs == null ? "—" : requestHealth.maxLatencyMs.toFixed(0) + " ms"}</p></div>
                      <div><p className="text-xs text-muted-foreground">Slow requests (≥2s)</p><p className="num text-sm font-semibold">{requestHealth.slowRequests}</p></div>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Last request: {requestHealth.lastRequestTimestamp == null ? "—" : new Date(requestHealth.lastRequestTimestamp).toLocaleTimeString()} · {requestHealth.lastOutcome ?? "no requests recorded"}. Counts client fetch attempts, including query retries, while this page remains open; they reset with the page session and do not measure exchange-wide uptime.</p>
                  </div>
                )}
                {samplingQuality && (
                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Snapshot quality · this page session</h4>
                    <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      <div><p className="text-xs text-muted-foreground">Observed</p><p className="num text-sm font-semibold">{samplingQuality.total}</p></div>
                      <div><p className="text-xs text-muted-foreground">Usable</p><p className="num text-sm font-semibold">{samplingQuality.usable}</p></div>
                      <div><p className="text-xs text-muted-foreground">Stale</p><p className="num text-sm font-semibold">{samplingQuality.stale}</p></div>
                      <div><p className="text-xs text-muted-foreground">Invalid</p><p className="num text-sm font-semibold">{samplingQuality.invalid}</p></div>
                      <div><p className="text-xs text-muted-foreground">Insufficient depth</p><p className="num text-sm font-semibold">{samplingQuality.insufficient_depth}</p></div>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Counts each unique contract/timestamp once while this page remains open. These counters describe snapshots received by this page; failed network requests are not included, and the counters reset when the page session ends.</p>
                  </div>
                )}
                {samplingCoverage && (
                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Sampling coverage · actual saved observations</h4>
                    <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div><p className="text-xs text-muted-foreground">Collection span</p><p className="num text-sm font-semibold">{(samplingCoverage.collectionDurationMs / 60_000).toFixed(1)} min</p></div>
                      <div><p className="text-xs text-muted-foreground">Connected intervals</p><p className="num text-sm font-semibold">{samplingCoverage.connectedTransitions}</p></div>
                      <div><p className="text-xs text-muted-foreground">Long gaps (&gt;30s)</p><p className="num text-sm font-semibold">{samplingCoverage.longGapTransitions}</p></div>
                      <div><p className="text-xs text-muted-foreground">Connected coverage</p><p className="num text-sm font-semibold">{samplingCoverage.connectedTransitionPct == null ? "—" : samplingCoverage.connectedTransitionPct.toFixed(1) + "%"}</p></div>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Median gap: {samplingCoverage.medianGapMs == null ? "—" : (samplingCoverage.medianGapMs / 1000).toFixed(1) + " s"} · Maximum gap: {samplingCoverage.maxGapMs == null ? "—" : (samplingCoverage.maxGapMs / 1000).toFixed(1) + " s"}. Coverage measures saved snapshot intervals only; it does not estimate missed market events or prove continuous exchange availability.</p>
                  </div>
                )}
                {pressureStability && (
                  <div className="mt-4 border-t border-border pt-3">
                    <h4 className="text-xs font-semibold">Pressure persistence · latest {pressureStability.snapshots} snapshots</h4>
                    {pressureStability.snapshots >= 2 ? (
                      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                        <div><p className="text-xs text-muted-foreground">Pressure changes</p><p className="num text-sm font-semibold">{pressureStability.pressureFlipCount}</p></div>
                        <div><p className="text-xs text-muted-foreground">Change rate</p><p className="num text-sm font-semibold">{pressureStability.pressureFlipRatePct == null ? "—" : pressureStability.pressureFlipRatePct.toFixed(1) + "%"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Average run</p><p className="num text-sm font-semibold">{pressureStability.averageRunLength == null ? "—" : pressureStability.averageRunLength.toFixed(1) + " snapshots"}</p></div>
                        <div><p className="text-xs text-muted-foreground">Longest run</p><p className="num text-sm font-semibold">{pressureStability.longestRun} snapshots</p></div>
                        <div><p className="text-xs text-muted-foreground">Median snapshot gap</p><p className="num text-sm font-semibold">{pressureStability.medianGapMs == null ? "—" : (pressureStability.medianGapMs / 1000).toFixed(1) + " s"}</p></div>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">At least two saved snapshots are needed to measure pressure persistence.</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">Pressure changes are counted only across consecutive observations no more than 30 seconds apart. Long gaps break a persistence run and are excluded from the change-rate denominator. This describes observed label continuity only; it does not establish market direction, predictive strength, or a trade signal.</p>
                  </div>
                )}
              </div>
            </div>
          ) : <p className="text-sm text-muted-foreground">Choose a contract to inspect depth.</p>}
        </Panel>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        <Activity className="mt-0.5 h-4 w-4 shrink-0" />
        This page only reads public market data. It cannot place, cancel, or modify orders. TheTrueTrade is the sole exchange integration target. Historical research modules already present in this repository are separate legacy tooling and are not used as a live quote source or fallback. Order-book snapshots and quote references are TheTrueTrade-only. Contract-specific max leverage and maintenance-margin tiers are not available through the documented public API and are never inferred from Binance. The paper dashboard and strategy simulation remain synthetic and separate from these exchange feeds. Last traded and index prices must not be treated as mark price.
      </div>
      <RiskNotice />
    </div>
  );
}
