import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bell, Bot, Check, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Panel, RiskNotice, Stat } from "@/components/app/Panel";
import { CandleChart } from "@/components/app/CandleChart";
import { TheTrueTradePaperPanel } from "@/components/app/TheTrueTradePaperPanel";
import { pct, pnlClass, px, time, usd } from "@/components/app/format";
import { SYMBOLS } from "@/lib/trading/market";
import { getPaperBotStartBlockReason } from "@/lib/trading/paper-data-guard";
import { defaultStops, lastPrice, unrealized, useTrading } from "@/lib/trading/store";
import type { Side } from "@/lib/trading/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Dashboard — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Portfolio, watchlist, charts, positions and paper trading in one risk-controlled dashboard." },
      { property: "og:title", content: "Dashboard — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Portfolio, watchlist, charts, positions and paper trading in one risk-controlled dashboard." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const t = useTrading();
  const { state, equity } = t;
  const [symbol, setSymbol] = useState("BTC/USDT");
  const candles = state.candles[symbol] ?? [];
  const price = lastPrice(state, symbol);
  const unreal = state.positions.reduce((s, p) => s + unrealized(p, lastPrice(state, p.symbol)), 0);
  const realized = state.trades.reduce((s, x) => s + x.pnl, 0);
  const wins = state.trades.filter((x) => x.pnl > 0).length;
  const dayPnl = equity - state.dayStartEquity;
  const posOnSymbol = state.positions.find((p) => p.symbol === symbol);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Equity" value={usd(equity)} sub={`Start ${usd(state.dayStartEquity)}`} />
        <Stat label="Today P&L" value={usd(dayPnl)} sub={pct((dayPnl / state.dayStartEquity) * 100)} tone={pnlClass(dayPnl)} />
        <Stat label="Unrealized" value={usd(unreal)} sub={`${state.positions.length} open`} tone={pnlClass(unreal)} />
        <Stat label="Realized" value={usd(realized)} sub={`${state.trades.length} trades`} tone={pnlClass(realized)} />
        <Stat label="Win rate" value={state.trades.length ? `${((wins / state.trades.length) * 100).toFixed(0)}%` : "—"} sub="paper session" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)_300px]">
        <Panel title="Watchlist" className="xl:row-span-2">
          <div className="-m-2 flex flex-col">
            {SYMBOLS.map((s) => {
              const c = state.candles[s.symbol] ?? [];
              const last = c[c.length - 1]?.c ?? 0;
              const ref = c[c.length - 25]?.c ?? last;
              const ch = ref ? ((last - ref) / ref) * 100 : 0;
              return (
                <button key={s.symbol} onClick={() => setSymbol(s.symbol)} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-accent ${symbol === s.symbol ? "bg-accent" : ""}`}>
                  <span className="truncate font-medium">{s.symbol}</span>
                  <span className="text-right">
                    <span className="num block">{px(last)}</span>
                    <span className={`num block text-xs ${pnlClass(ch)}`}>{pct(ch)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-2 normal-case tracking-normal">
              <span className="text-sm font-semibold text-foreground">{symbol}</span>
              <span className="num text-sm text-foreground">{px(price)}</span>
              <span>1h · EMA {state.strategy.emaFast}/{state.strategy.emaSlow}</span>
            </span>
          }
          action={<Badge variant="outline">Simulated feed</Badge>}
        >
          <CandleChart
            candles={candles}
            emaFast={state.strategy.emaFast}
            emaSlow={state.strategy.emaSlow}
            lines={posOnSymbol ? [
              { y: posOnSymbol.entry, label: "Entry", tone: "primary" as const },
              ...(posOnSymbol.stopLoss != null ? [{ y: posOnSymbol.stopLoss, label: "SL", tone: "loss" as const }] : []),
              ...(posOnSymbol.takeProfit != null ? [{ y: posOnSymbol.takeProfit, label: "TP", tone: "profit" as const }] : []),
            ] : []}
          />
        </Panel>

        <div className="space-y-4">
          <TradeTicket symbol={symbol} price={price} />
          <BotCard />
        </div>

        <div className="space-y-4 xl:col-span-2">
          {state.proposals.length > 0 && (
            <Panel title="Signals awaiting your confirmation">
              <div className="space-y-2">
                {state.proposals.map((p) => (
                  <div key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-md border border-border p-3">
                    <div className="min-w-0 text-sm">
                      <span className={p.signal.side === "long" ? "text-profit" : "text-loss"}>{p.signal.side.toUpperCase()}</span> {p.symbol} · score <span className="num">{p.signal.score}</span>
                      <div className="truncate text-xs text-muted-foreground">{p.signal.reasons.slice(0, 3).join(" · ")}</div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => t.acceptProposal(p.id)} className="gap-1"><Check className="h-4 w-4" />Confirm</Button>
                      <Button size="sm" variant="ghost" onClick={() => t.dismissProposal(p.id)} aria-label="Dismiss"><X className="h-4 w-4" /></Button>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}
          <Panel title="Account">
            <Tabs defaultValue="positions">
              <TabsList>
                <TabsTrigger value="positions">Positions ({state.positions.length})</TabsTrigger>
                <TabsTrigger value="orders">Orders</TabsTrigger>
                <TabsTrigger value="history">Trade history</TabsTrigger>
                <TabsTrigger value="equity">Equity</TabsTrigger>
              </TabsList>
              <TabsContent value="positions"><PositionsTable /></TabsContent>
              <TabsContent value="orders">
                <Table>
                  <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Symbol</TableHead><TableHead>Side</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Status</TableHead><TableHead>Note</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {state.orders.length === 0 && <Empty cols={7} text="No orders yet" />}
                    {state.orders.slice(0, 30).map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="num text-xs">{time(o.t)}</TableCell><TableCell>{o.symbol}</TableCell>
                        <TableCell className={o.side === "long" ? "text-profit" : "text-loss"}>{o.side}</TableCell>
                        <TableCell className="num text-right">{o.qty.toFixed(5)}</TableCell><TableCell className="num text-right">{px(o.price)}</TableCell>
                        <TableCell><Badge variant={o.status === "filled" ? "secondary" : "destructive"}>{o.status}</Badge></TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-muted-foreground">{o.note}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TabsContent>
              <TabsContent value="history">
                <Table>
                  <TableHeader><TableRow><TableHead>Closed</TableHead><TableHead>Symbol</TableHead><TableHead>Side</TableHead><TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Exit</TableHead><TableHead className="text-right">P&L</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {state.trades.length === 0 && <Empty cols={7} text="No closed trades yet" />}
                    {state.trades.slice(0, 50).map((x) => (
                      <TableRow key={x.id}>
                        <TableCell className="num text-xs">{time(x.closedAt)}</TableCell><TableCell>{x.symbol}</TableCell><TableCell>{x.side}</TableCell>
                        <TableCell className="num text-right">{px(x.entry)}</TableCell><TableCell className="num text-right">{px(x.exit)}</TableCell>
                        <TableCell className={`num text-right ${pnlClass(x.pnl)}`}>{usd(x.pnl)}</TableCell><TableCell className="text-xs">{x.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TabsContent>
              <TabsContent value="equity">
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={[...state.equityHistory, { t: state.now, equity }]}>
                      <XAxis dataKey="t" hide />
                      <YAxis domain={["auto", "auto"]} width={70} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                      <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)" }} labelFormatter={(v) => time(Number(v))} formatter={(v) => usd(Number(v))} />
                      <Area dataKey="equity" stroke="var(--primary)" fill="var(--primary)" fillOpacity={0.12} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </TabsContent>
            </Tabs>
          </Panel>
        </div>

        <Panel title={<span className="flex items-center gap-1.5"><Bell className="h-3.5 w-3.5" />Alerts</span>}>
          <ul className="max-h-80 space-y-2 overflow-y-auto">
            {state.alerts.map((a) => (
              <li key={a.id} className={`rounded-md border-l-2 bg-muted/40 px-3 py-2 text-xs ${a.level === "danger" ? "border-loss" : a.level === "warn" ? "border-warning" : "border-primary"}`}>
                <div className="num text-[10px] text-muted-foreground">{time(a.t)}</div>
                {a.text}
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <TheTrueTradePaperPanel />
      <RiskNotice />
    </div>
  );

  function PositionsTable() {
    return (
      <Table>
        <TableHeader><TableRow><TableHead>Symbol</TableHead><TableHead>Side</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Mark</TableHead><TableHead className="text-right">SL / TP</TableHead><TableHead className="text-right">P&L</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>
          {state.positions.length === 0 && <Empty cols={8} text="No open positions" />}
          {state.positions.map((p) => {
            const mark = lastPrice(state, p.symbol);
            const u = unrealized(p, mark);
            return (
              <TableRow key={p.id}>
                <TableCell>{p.symbol}</TableCell>
                <TableCell className={p.side === "long" ? "text-profit" : "text-loss"}>{p.side} {p.leverage}x</TableCell>
                <TableCell className="num text-right">{p.qty.toFixed(5)}</TableCell>
                <TableCell className="num text-right">{px(p.entry)}</TableCell>
                <TableCell className="num text-right">{px(mark)}</TableCell>
                <TableCell className="num text-right text-xs">{p.stopLoss ? px(p.stopLoss) : "—"} / {p.takeProfit ? px(p.takeProfit) : "—"}</TableCell>
                <TableCell className={`num text-right ${pnlClass(u)}`}>{usd(u)}</TableCell>
                <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => t.closePosition(p.id)}>Close</Button></TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }
}

function Empty({ cols, text }: { cols: number; text: string }) {
  return (
    <TableRow><TableCell colSpan={cols} className="py-6 text-center text-sm text-muted-foreground">{text}</TableCell></TableRow>
  );
}

function TradeTicket({ symbol, price }: { symbol: string; price: number }) {
  const { state, equity, placeOrder } = useTrading();
  const maxNotional = (equity * state.risk.maxPositionPct) / 100;
  const [notional, setNotional] = useState("500");
  const [lev, setLev] = useState("1");
  const [confirmed, setConfirmed] = useState(false);
  const submit = (side: Side) => {
    const n = Number(notional);
    const { stopLoss, takeProfit } = defaultStops(side, price, state.risk);
    const before = state.orders.length;
    placeOrder({ symbol, side, qty: n / price, price, leverage: Number(lev), stopLoss, takeProfit }, confirmed);
    setConfirmed(false);
    void before;
    toast.message(`Order sent to risk engine: ${side.toUpperCase()} ${symbol}`, { description: "Check the Orders tab for the result." });
  };
  return (
    <Panel title="Paper trade ticket" action={<Badge className="bg-primary/15 text-primary hover:bg-primary/15">Paper</Badge>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="notional" className="text-xs">Size (USDT)</Label><Input id="notional" className="num" value={notional} onChange={(e) => setNotional(e.target.value)} inputMode="decimal" /></div>
          <div className="space-y-1"><Label htmlFor="lev" className="text-xs">Leverage</Label><Input id="lev" className="num" value={lev} onChange={(e) => setLev(e.target.value)} inputMode="numeric" /></div>
        </div>
        <p className="num text-xs text-muted-foreground">Max {usd(maxNotional)} · SL {state.risk.stopLossPct}% · TP {state.risk.takeProfitPct}% · max {state.risk.maxLeverage}x</p>
        <label className="flex items-center gap-2 text-xs"><Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />I confirm this order and its risk</label>
        <div className="grid grid-cols-2 gap-2">
          <Button className="bg-profit text-background hover:bg-profit/90" onClick={() => submit("long")}>Buy / Long</Button>
          <Button className="bg-loss text-destructive-foreground hover:bg-loss/90" onClick={() => submit("short")}>Sell / Short</Button>
        </div>
      </div>
    </Panel>
  );
}

function BotCard() {
  const { state, setBot } = useTrading();
  const [sym, setSym] = useState(state.botSymbol);
  const last = state.logs.find((l) => l.kind === "signal");
  return (
    <Panel title={<span className="flex items-center gap-1.5"><Bot className="h-3.5 w-3.5" />Bot status</span>}>
      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">State</span>
          <Badge className={state.botRunning ? "bg-profit/15 text-profit hover:bg-profit/15" : "bg-muted text-muted-foreground hover:bg-muted"}>{state.botRunning ? "Running" : "Stopped"}</Badge>
        </div>
        <select aria-label="Bot symbol" value={sym} onChange={(e) => setSym(e.target.value)} disabled={state.botRunning} className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm">
          {SYMBOLS.map((s) => <option key={s.symbol}>{s.symbol}</option>)}
        </select>
        <div className="text-xs text-muted-foreground">Last signal: {last ? last.message : "none yet"}</div>
        <div className="text-xs text-muted-foreground">Confirmation {state.risk.requireConfirmation ? "required" : "OFF"} · evaluates each closed candle</div>
        {!state.botRunning && getPaperBotStartBlockReason("synthetic") && (
          <div role="status" className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-muted-foreground">
            {getPaperBotStartBlockReason("synthetic")}
          </div>
        )}
        <Button className="w-full" variant={state.botRunning ? "outline" : "default"} disabled={!state.botRunning && Boolean(getPaperBotStartBlockReason("synthetic"))} onClick={() => setBot(!state.botRunning, sym)}>{state.botRunning ? "Stop bot" : "Start bot (paper)"}</Button>
        <Link to="/strategy" className="block text-center text-xs text-primary hover:underline">Strategy settings →</Link>
      </div>
    </Panel>
  );
}