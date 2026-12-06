import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import type { DemoD1Database } from "./thetruetrade-demo-worker";
import { createTheTrueTradePaperState, type TheTrueTradePaperState } from "./thetruetrade-paper";

type CloudflareRequest = Request & {
  runtime?: {
    cloudflare?: {
      env?: { BOT_DB?: DemoD1Database };
    };
  };
};

type EngineRow = {
  enabled: number;
  emergency_stop: number;
  symbol: string;
  ticker_id: string;
  state_json: string;
  revision: number;
  daily_loss_limit_pct: number;
  day_start_balance: number;
  day_start_date: string;
  last_snapshot_at: number | null;
  last_tick_at: number | null;
  last_error: string | null;
};

type TradeRow = {
  trade_id: string;
  side: "long" | "short";
  qty: number;
  entry_price: number;
  exit_price: number;
  opened_at: number;
  closed_at: number;
  gross_pnl: number;
  fees: number;
  net_pnl: number;
  reason: string;
};

type EventRow = {
  event_id: string;
  event_type: string;
  occurred_at: number;
  message: string;
  revision: number;
};

function getDatabase(): DemoD1Database {
  const request = getRequest() as CloudflareRequest;
  const database = request.runtime?.cloudflare?.env?.BOT_DB;
  if (!database) throw new Error("Cloudflare D1 binding BOT_DB is not connected to this Worker yet.");
  return database;
}

function parseState(raw: string, symbol: string): TheTrueTradePaperState {
  const parsed = JSON.parse(raw) as Partial<TheTrueTradePaperState>;
  if (
    !parsed || typeof parsed.balance !== "number" || !Number.isFinite(parsed.balance) ||
    !Array.isArray(parsed.trades) || (parsed.position !== null && typeof parsed.position !== "object")
  ) {
    throw new Error("Stored demo state is invalid; automatic demo execution is blocked.");
  }
  return { ...createTheTrueTradePaperState(symbol), ...parsed, running: false };
}

function publicError(error: unknown): string {
  return error instanceof Error ? error.message : "Cloud demo state is unavailable.";
}

async function readEngine(db: DemoD1Database): Promise<EngineRow | null> {
  return db.prepare(`
    SELECT enabled, emergency_stop, symbol, ticker_id, state_json, revision,
      daily_loss_limit_pct, day_start_balance, day_start_date,
      last_snapshot_at, last_tick_at, last_error
    FROM demo_engine_state WHERE id = 'primary'
  `).first<EngineRow>();
}

export const getTheTrueTradeDemoCloudState = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const db = getDatabase();
    const row = await readEngine(db);
    if (!row) return { ok: false as const, error: "Cloud demo schema is not initialized. Apply migration 0001 first." };

    const [tradeResult, eventResult] = await Promise.all([
      db.prepare(`
        SELECT trade_id, side, qty, entry_price, exit_price, opened_at, closed_at,
          gross_pnl, fees, net_pnl, reason
        FROM demo_trades ORDER BY closed_at DESC LIMIT 100
      `).all<TradeRow>(),
      db.prepare(`
        SELECT event_id, event_type, occurred_at, message, revision
        FROM demo_events ORDER BY occurred_at DESC LIMIT 30
      `).all<EventRow>(),
    ]);
    const state = parseState(row.state_json, row.symbol);
    return {
      ok: true as const,
      enabled: row.enabled === 1,
      emergencyStop: row.emergency_stop === 1,
      symbol: row.symbol,
      tickerId: row.ticker_id,
      revision: row.revision,
      dailyLossLimitPct: row.daily_loss_limit_pct,
      dayStartBalance: row.day_start_balance,
      dayStartDate: row.day_start_date,
      lastSnapshotAt: row.last_snapshot_at,
      lastTickAt: row.last_tick_at,
      lastError: row.last_error,
      state: { ...state, running: row.enabled === 1 },
      trades: tradeResult.results,
      events: eventResult.results,
    };
  } catch (error) {
    return { ok: false as const, error: publicError(error) };
  }
});

export const controlTheTrueTradeDemoCloud = createServerFn({ method: "POST" })
  .inputValidator((value) => z.object({
    action: z.enum(["start", "stop", "emergency_stop", "reset_emergency"]),
  }).parse(value))
  .handler(async ({ data }) => {
    try {
      const db = getDatabase();
      const row = await readEngine(db);
      if (!row) return { ok: false as const, error: "Cloud demo schema is not initialized. Apply migration 0001 first." };

      const state = parseState(row.state_json, row.symbol);
      if (data.action === "start" && row.emergency_stop === 1) {
        return { ok: false as const, error: "Emergency stop is active. Reset it explicitly before starting demo mode." };
      }
      if (data.action === "reset_emergency" && row.enabled === 1) {
        return { ok: false as const, error: "Stop demo mode before resetting the emergency stop." };
      }

      const now = Date.now();
      const enabled = data.action === "start" ? 1 : 0;
      const emergencyStop = data.action === "emergency_stop" ? 1 : data.action === "reset_emergency" ? 0 : row.emergency_stop;
      const lastMessage = data.action === "start"
        ? "Cloud demo started. Monitoring TheTrueTrade public order books once per minute."
        : data.action === "stop"
          ? state.position ? "Stop requested. The worker will close the open demo position at the next fresh quote." : "Cloud demo stopped."
          : data.action === "emergency_stop"
            ? state.position ? "Emergency stop requested. The worker will close the open demo position at the next fresh quote." : "Emergency stop active. No new demo entries are allowed."
            : "Emergency stop reset. Demo remains paused until Start demo is pressed.";
      const nextState = { ...state, running: enabled === 1, lastMessage };
      const revision = row.revision + 1;
      const updated = await db.prepare(`
        UPDATE demo_engine_state
        SET enabled = ?, emergency_stop = ?, state_json = ?, revision = ?,
          last_error = NULL, updated_at = ?
        WHERE id = 'primary' AND revision = ?
        RETURNING revision
      `).bind(enabled, emergencyStop, JSON.stringify(nextState), revision, now, row.revision)
        .first<{ revision: number }>();
      if (!updated) return { ok: false as const, error: "Demo state changed in another request. Refresh status and try again." };

      const eventId = `control:${revision}:${data.action}`;
      await db.prepare(`
        INSERT OR IGNORE INTO demo_events (event_id, event_type, occurred_at, message, revision, payload_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(
        eventId,
        `control_${data.action}`,
        now,
        lastMessage,
        revision,
        JSON.stringify({ enabled: enabled === 1, emergencyStop: emergencyStop === 1 }),
      ).run();

      return { ok: true as const, enabled: enabled === 1, emergencyStop: emergencyStop === 1, revision, message: lastMessage };
    } catch (error) {
      return { ok: false as const, error: publicError(error) };
    }
  });
