import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Activity, RefreshCw, RadioTower } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, RiskNotice } from "@/components/app/Panel";
import { getTheTrueTradeMarkets, getTheTrueTradeOrderBook } from "@/lib/trading.functions";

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
  const [selected, setSelected] = useState("");
  const marketsQuery = useQuery({
    queryKey: ["thetruetrade-markets"],
    queryFn: () => fetchMarkets(),
    refetchInterval: 30_000,
    retry: 1,
  });
  const bookQuery = useQuery({
    queryKey: ["thetruetrade-orderbook", selected],
    queryFn: () => fetchBook({ data: { tickerId: selected } }),
    enabled: Boolean(selected),
    refetchInterval: 10_000,
    retry: 1,
  });
  const markets = marketsQuery.data?.ok ? marketsQuery.data.markets : [];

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
                  <th className="py-3 pr-4 text-right">Funding</th><th className="py-3 pr-4 text-right">Next funding</th><th className="py-3 text-right">Funding time</th>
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
                    <td className="num py-3 text-right">{market.nextFundingAt == null ? "—" : new Date(market.nextFundingAt).toLocaleTimeString()}</td>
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
            </div>
          ) : <p className="text-sm text-muted-foreground">Choose a contract to inspect depth.</p>}
        </Panel>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        <Activity className="mt-0.5 h-4 w-4 shrink-0" />
        This page only reads public contract summaries and order-book snapshots. It cannot place, cancel, or modify orders. The documented feed provides contract summaries and order-book snapshots, not OHLCV candles or an explicit mark-price stream. Last traded and index prices are displayed separately and must not be treated as mark price. Strategy and backtest still use separately labelled synthetic paper data until a verified candle source is integrated.
      </div>
      <RiskNotice />
    </div>
  );
}
