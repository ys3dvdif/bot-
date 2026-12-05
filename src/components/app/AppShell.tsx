import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, type ReactNode } from "react";
import { Activity, BarChart3, FlaskConical, KeyRound, LayoutDashboard, ScrollText, ShieldAlert, SlidersHorizontal, OctagonX, RadioTower, GitBranch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTrading } from "@/lib/trading/store";
import { getCredentialStatus } from "@/lib/trading.functions";
import { usd } from "./format";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/strategy", label: "Strategy & AI", icon: SlidersHorizontal },
  { to: "/versions", label: "Strategy Versions", icon: GitBranch },
  { to: "/risk", label: "Risk Controls", icon: ShieldAlert },
  { to: "/backtest", label: "Backtesting", icon: FlaskConical },
  { to: "/markets", label: "Live Markets", icon: RadioTower },
  { to: "/settings", label: "API & Live Mode", icon: KeyRound },
  { to: "/logs", label: "Audit Logs", icon: ScrollText },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const { state, equity, killSwitch, resetKill, setLiveConfigured } = useTrading();
  const fetchStatus = useServerFn(getCredentialStatus);
  const { data } = useQuery({ queryKey: ["credential-status"], queryFn: () => fetchStatus() });
  useEffect(() => {
    if (data) setLiveConfigured(data.liveTradingEnabled);
  }, [data, setLiveConfigured]);

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <BarChart3 className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Yaqoobi AI</div>
            <div className="text-[11px] text-muted-foreground">Trading Bot</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-3">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} activeOptions={{ exact: true }} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground" activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-medium" }}>
              <n.icon className="h-4 w-4" />
              {n.label}
            </Link>
          ))}
        </nav>
        <p className="px-5 py-4 text-[11px] leading-relaxed text-muted-foreground">Risk-controlled software. Not financial advice. No guaranteed returns.</p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-border bg-background/90 px-4 py-3 backdrop-blur md:px-6">
          <Badge className={state.mode === "paper" ? "bg-primary/15 text-primary hover:bg-primary/15" : "bg-loss text-destructive-foreground"}>{state.mode === "paper" ? "PAPER TRADING" : "LIVE"}</Badge>
          <Badge variant="outline" className="gap-1.5">
            <Activity className={`h-3 w-3 ${state.botRunning ? "text-profit" : "text-muted-foreground"}`} />
            Bot {state.botRunning ? `running · ${state.botSymbol}` : "stopped"}
          </Badge>
          {state.risk.killSwitch && <Badge className="bg-loss text-destructive-foreground hover:bg-loss">KILL SWITCH ACTIVE</Badge>}
          <div className="num ml-auto text-sm">
            <span className="text-muted-foreground">Equity </span>
            {usd(equity)}
          </div>
          {state.risk.killSwitch ? (
            <Button size="sm" variant="outline" onClick={resetKill}>Reset kill switch</Button>
          ) : (
            <Button size="sm" variant="destructive" onClick={killSwitch} className="gap-1.5">
              <OctagonX className="h-4 w-4" /> Kill switch
            </Button>
          )}
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b border-border px-3 py-2 md:hidden">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} activeOptions={{ exact: true }} className="shrink-0 rounded-md px-3 py-1.5 text-xs text-muted-foreground" activeProps={{ className: "bg-secondary text-foreground" }}>
              {n.label}
            </Link>
          ))}
        </nav>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}