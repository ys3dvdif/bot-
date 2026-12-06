import { analyzeTheTrueTradeOrderBook, type OrderBookIntelligence } from "./orderbook-intelligence";
import { closeTheTrueTradePaperPosition, applyTheTrueTradePaperSnapshot, createTheTrueTradePaperState, type TheTrueTradePaperState } from "./thetruetrade-paper";
import { fetchTheTrueTradeOrderBook } from "./thetruetrade";

export interface DemoD1Statement {
  bind(...values: unknown[]): DemoD1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface DemoD1Database {
  prepare(sql: string): DemoD1Statement;
  batch(statements: DemoD1Statement[]): Promise<unknown[]>;
}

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
};

function parseState(raw: string, symbol: string): TheTrueTradePaperState {
  try {
    const value = JSON.parse(raw) as Partial<TheTrueTradePaperState>;
    if (
      value && typeof value.balance === "number" && Number.isFinite(value.balance) &&
      Array.isArray(value.trades) && (value.position === null || typeof value.position === "object")
    ) {
      return { ...createTheTrueTradePaperState(symbol), ...value, running: false };
    }
  } catch {
    // A corrupt state must fail closed below.
  }
  throw new Error("Stored TheTrueTrade demo state is invalid; engine remains paused.");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "TheTrueTrade demo worker failed.";
}

function freshQuote(book: Awaited<ReturnType<typeof fetchTheTrueTradeOrderBook>>, now: number): OrderBookIntelligence {
  return analyzeTheTrueTradeOrderBook(book, now);
}

export async function runTheTrueTradeDemoWorkerTick(
  db: DemoD1Database,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<{ status: "idle" | "busy" | "processed"; message?: string }> {
  const initial = await db.prepare(
    "SELECT enabled, emergency_stop, state_json FROM demo_engine_state WHERE id = 'primary'",
  ).first<Pick<EngineRow, "enabled" | "emergency_stop" | "state_json">>();
  if (!initial) throw new Error("Demo engine is not initialized. Apply the D1 migration first.");

  let initialState: TheTrueTradePaperState;
  try {
    initialState = parseState(initial.state_json, "BTC/USDT");
  } catch {
    await db.prepare(
      "UPDATE demo_engine_state SET enabled = 0, last_error = ?, updated_at = ? WHERE id = 'primary'",
    ).bind("Stored demo state is invalid; automatic execution was paused.", now).run();
    throw new Error("Stored TheTrueTrade demo state is invalid; engine was paused.");
  }

  if (!initial.enabled && !initialState.position) {
    // Record scheduled invocations even while paused so the dashboard heartbeat is truthful.
    await db.prepare(
      "UPDATE demo_engine_state SET last_tick_at = ?, updated_at = ? WHERE id = 'primary' AND enabled = 0 AND lease_token IS NULL",
    ).bind(now, now).run();
    return { status: "idle" };
  }

  const leaseToken = crypto.randomUUID();
  const lease = await db.prepare(`
    UPDATE demo_engine_state
    SET lease_token = ?, lease_expires_at = ?, updated_at = ?
    WHERE id = 'primary' AND (lease_expires_at IS NULL OR lease_expires_at < ?)
    RETURNING enabled, emergency_stop, symbol, ticker_id, state_json, revision,
      daily_loss_limit_pct, day_start_balance, day_start_date
  `).bind(leaseToken, now + 45_000, now, now).first<EngineRow>();
  if (!lease) return { status: "busy" };

  try {
    let state = parseState(lease.state_json, lease.symbol);
    let enabled = lease.enabled === 1 && lease.emergency_stop !== 1;
    let emergencyStop = lease.emergency_stop === 1;
    let dayStartBalance = lease.day_start_balance;
    let dayStartDate = lease.day_start_date;
    const today = new Date(now).toISOString().slice(0, 10);
    if (dayStartDate !== today) {
      dayStartDate = today;
      dayStartBalance = state.balance;
    }

    let intelligence: OrderBookIntelligence | null = null;
    let snapshotAt: number | null = null;
    let feedError: string | null = null;
    if (enabled || state.position) {
      try {
        const book = await fetchTheTrueTradeOrderBook(lease.ticker_id, fetcher, now);
        snapshotAt = book.timestamp;
        intelligence = freshQuote(book, now);
        if (enabled && intelligence.quality === "fresh") {
          state = applyTheTrueTradePaperSnapshot(
            { ...state, running: true },
            intelligence,
            book.timestamp,
            now,
          );
        } else if (enabled) {
          state = {
            ...state,
            running: true,
            lastMessage: intelligence.quality === "fresh"
              ? state.lastMessage
              : "Entry/exit evaluation blocked: waiting for a fresh, valid TheTrueTrade order book.",
          };
        } else if (state.position && intelligence.quality === "fresh") {
          state = closeTheTrueTradePaperPosition(
            { ...state, running: false },
            intelligence,
            now,
          );
        } else if (state.position) {
          state = { ...state, running: false, lastMessage: "Stop requested; waiting for a fresh TheTrueTrade quote to close the demo position." };
        }
      } catch (error) {
        feedError = errorMessage(error);
        state = {
          ...state,
          running: enabled,
          lastMessage: state.position
            ? "Stop/close is pending: TheTrueTrade quote is unavailable or invalid."
            : "No demo trade: TheTrueTrade order-book feed is unavailable.",
        };
      }
    }

    const dailyLossPct = dayStartBalance > 0
      ? ((state.balance - dayStartBalance) / dayStartBalance) * 100
      : 0;
    let haltReason: string | null = null;
    if (enabled && dailyLossPct <= -Math.abs(lease.daily_loss_limit_pct)) {
      enabled = false;
      haltReason = `Daily loss limit reached (${dailyLossPct.toFixed(2)}%). New demo entries are disabled.`;
      state = { ...state, running: false, lastMessage: haltReason };
      if (state.position && intelligence?.quality === "fresh") {
        state = closeTheTrueTradePaperPosition(state, intelligence, now);
        state = { ...state, running: false, lastMessage: `${haltReason} Open demo position closed at the latest fresh quote.` };
      }
    }

    if (emergencyStop) {
      enabled = false;
      state = { ...state, running: false };
      if (state.position && intelligence?.quality === "fresh") {
        state = closeTheTrueTradePaperPosition(state, intelligence, now);
        state = { ...state, running: false, lastMessage: "Emergency stop: demo position closed at the latest fresh quote." };
      }
    } else if (!enabled && state.position && intelligence?.quality === "fresh") {
      state = closeTheTrueTradePaperPosition(state, intelligence, now);
      state = { ...state, running: false, lastMessage: "Demo stopped; open position closed at the latest fresh quote." };
    }

    const previousPosition = initialState.position;
    const latestTrade = state.trades[0];
    const previousTradeId = initialState.trades[0]?.id;
    const closedTrade = latestTrade && latestTrade.id !== previousTradeId ? latestTrade : null;
    const openedPosition = !previousPosition && state.position ? state.position : null;
    const eventType = closedTrade ? "trade_closed" : openedPosition ? "trade_opened" : feedError ? "feed_error" : haltReason ? "risk_stop" : "snapshot";
    const message = feedError ?? haltReason ?? state.lastMessage;
    const revision = lease.revision + 1;
    const eventId = snapshotAt === null
      ? `${eventType}:${now}`
      : `${lease.ticker_id}:${snapshotAt}:${eventType}`;
    const payload = {
      symbol: lease.symbol,
      tickerId: lease.ticker_id,
      snapshotAt,
      quality: intelligence?.quality ?? "unavailable",
      pressure: intelligence?.pressure ?? null,
      spreadBps: intelligence?.spreadBps ?? null,
      midPrice: intelligence?.midPrice ?? null,
      dailyLossPct,
      enabled,
      emergencyStop,
    };

    const statements: DemoD1Statement[] = [
      db.prepare(`
        UPDATE demo_engine_state
        SET enabled = ?, state_json = ?, revision = ?, day_start_balance = ?,
          day_start_date = ?, last_snapshot_at = ?, last_tick_at = ?, last_error = ?,
          lease_token = NULL, lease_expires_at = NULL, updated_at = ?
        WHERE id = 'primary' AND lease_token = ? AND revision = ?
      `).bind(
        enabled ? 1 : 0,
        JSON.stringify({ ...state, running: enabled }),
        revision,
        dayStartBalance,
        dayStartDate,
        snapshotAt ?? state.lastSnapshotAt,
        now,
        feedError,
        now,
        leaseToken,
        lease.revision,
      ),
      db.prepare(`
        INSERT OR IGNORE INTO demo_events (event_id, event_type, occurred_at, message, revision, payload_json)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM demo_engine_state
          WHERE id = 'primary' AND revision = ? AND lease_token IS NULL
        )
      `).bind(eventId, eventType, now, message, revision, JSON.stringify(payload), revision),
    ];

    if (closedTrade) {
      statements.push(db.prepare(`
        INSERT OR IGNORE INTO demo_trades (
          trade_id, side, qty, entry_price, exit_price, opened_at, closed_at,
          gross_pnl, fees, net_pnl, reason, created_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM demo_engine_state
          WHERE id = 'primary' AND revision = ? AND lease_token IS NULL
        )
      `).bind(
        closedTrade.id, closedTrade.side, closedTrade.qty, closedTrade.entryPrice,
        closedTrade.exitPrice, closedTrade.openedAt, closedTrade.closedAt,
        closedTrade.grossPnl, closedTrade.fees, closedTrade.netPnl, closedTrade.reason, now,
        revision,
      ));
    }

    const results = await db.batch(statements);
    const firstResult = results[0] as { meta?: { changes?: number } } | undefined;
    if (firstResult?.meta?.changes === 0) return { status: "busy" };
    return { status: "processed", message };
  } catch (error) {
    await db.prepare(`
      UPDATE demo_engine_state
      SET lease_token = NULL, lease_expires_at = NULL, last_error = ?, updated_at = ?
      WHERE id = 'primary' AND lease_token = ?
    `).bind(errorMessage(error), now, leaseToken).run();
    throw error;
  }
}
