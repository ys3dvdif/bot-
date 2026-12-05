import { useMemo } from "react";
import { ema } from "@/lib/trading/indicators";
import type { Candle } from "@/lib/trading/types";

export function CandleChart({ candles, emaFast, emaSlow, lines = [], height = 340 }: { candles: Candle[]; emaFast: number; emaSlow: number; lines?: { y: number; label: string; tone: "profit" | "loss" | "primary" }[]; height?: number }) {
  const W = 1000;
  const H = height;
  const data = candles.slice(-90);
  const closesAll = candles.map((c) => c.c);
  const ef = useMemo(() => ema(closesAll, emaFast).slice(-90), [closesAll, emaFast]);
  const es = useMemo(() => ema(closesAll, emaSlow).slice(-90), [closesAll, emaSlow]);
  if (data.length === 0) return null;
  const hi = Math.max(...data.map((c) => c.h), ...lines.map((l) => l.y));
  const lo = Math.min(...data.map((c) => c.l), ...lines.map((l) => l.y));
  const pad = (hi - lo) * 0.06 || 1;
  const top = hi + pad;
  const bot = lo - pad;
  const y = (v: number) => ((top - v) / (top - bot)) * (H - 20) + 10;
  const cw = (W - 70) / data.length;
  const path = (arr: (number | null)[]) =>
    arr.map((v, i) => (v == null ? "" : `${i === 0 || arr[i - 1] == null ? "M" : "L"}${(i + 0.5) * cw},${y(v)}`)).join(" ");
  const last = data[data.length - 1]!;
  const ticks = Array.from({ length: 5 }, (_, i) => bot + ((top - bot) * (i + 0.5)) / 5);
  const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 1 ? 4 : 2 });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Candlestick chart">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={0} x2={W - 70} y1={y(t)} y2={y(t)} className="stroke-border" strokeDasharray="2 4" />
          <text x={W - 64} y={y(t) + 4} className="fill-muted-foreground num" fontSize={11}>{fmt(t)}</text>
        </g>
      ))}
      {data.map((c, i) => {
        const up = c.c >= c.o;
        const cls = up ? "fill-profit stroke-profit" : "fill-loss stroke-loss";
        const x = i * cw;
        return (
          <g key={c.t} className={cls}>
            <line x1={x + cw / 2} x2={x + cw / 2} y1={y(c.h)} y2={y(c.l)} strokeWidth={1} />
            <rect x={x + cw * 0.18} width={cw * 0.64} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} />
          </g>
        );
      })}
      <path d={path(ef)} className="stroke-chart-1" fill="none" strokeWidth={1.5} />
      <path d={path(es)} className="stroke-chart-4" fill="none" strokeWidth={1.5} />
      {lines.map((l) => (
        <g key={l.label} className={l.tone === "profit" ? "stroke-profit fill-profit" : l.tone === "loss" ? "stroke-loss fill-loss" : "stroke-primary fill-primary"}>
          <line x1={0} x2={W - 70} y1={y(l.y)} y2={y(l.y)} strokeDasharray="6 4" />
          <text x={4} y={y(l.y) - 4} fontSize={11} stroke="none">{l.label}</text>
        </g>
      ))}
      <rect x={W - 68} y={y(last.c) - 9} width={66} height={18} rx={3} className={last.c >= last.o ? "fill-profit" : "fill-loss"} />
      <text x={W - 64} y={y(last.c) + 4} fontSize={11} className="fill-background num">{fmt(last.c)}</text>
    </svg>
  );
}