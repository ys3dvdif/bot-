-- Durable, server-side TheTrueTrade paper-demo state.
-- Starts paused; the scheduled worker must never create a live exchange order.
CREATE TABLE IF NOT EXISTS demo_engine_state (
  id TEXT PRIMARY KEY NOT NULL CHECK (id = 'primary'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  emergency_stop INTEGER NOT NULL DEFAULT 0 CHECK (emergency_stop IN (0, 1)),
  symbol TEXT NOT NULL DEFAULT 'BTC/USDT',
  ticker_id TEXT NOT NULL DEFAULT 'BTCUSDT-PERP',
  state_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  daily_loss_limit_pct REAL NOT NULL DEFAULT 2.0 CHECK (daily_loss_limit_pct > 0 AND daily_loss_limit_pct <= 10),
  day_start_balance REAL NOT NULL DEFAULT 10000,
  day_start_date TEXT NOT NULL,
  lease_token TEXT,
  lease_expires_at INTEGER,
  last_snapshot_at INTEGER,
  last_tick_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_trades (
  trade_id TEXT PRIMARY KEY NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('long', 'short')),
  qty REAL NOT NULL,
  entry_price REAL NOT NULL,
  exit_price REAL NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER NOT NULL,
  gross_pnl REAL NOT NULL,
  fees REAL NOT NULL,
  net_pnl REAL NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('take_profit', 'stop_loss', 'pressure_reversal', 'manual')),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS demo_trades_closed_at_idx ON demo_trades(closed_at DESC);

CREATE TABLE IF NOT EXISTS demo_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  message TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS demo_events_occurred_at_idx ON demo_events(occurred_at DESC);

INSERT OR IGNORE INTO demo_engine_state (
  id, enabled, emergency_stop, symbol, ticker_id, state_json, revision,
  daily_loss_limit_pct, day_start_balance, day_start_date, updated_at
) VALUES (
  'primary', 0, 0, 'BTC/USDT', 'BTCUSDT-PERP',
  '{"running":false,"symbol":"BTC/USDT","balance":10000,"position":null,"trades":[],"consecutivePressure":null,"consecutiveCount":0,"lastSnapshotAt":null,"lastMessage":"Cloud demo is paused. Start it from the dashboard."}',
  0, 2.0, 10000, date('now'), unixepoch() * 1000
);
