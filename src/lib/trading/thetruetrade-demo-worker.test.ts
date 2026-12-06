import { describe, expect, it } from "vitest";
import {
  runTheTrueTradeDemoWorkerTick,
  type DemoD1Database,
  type DemoD1Statement,
} from "./thetruetrade-demo-worker";
import { createTheTrueTradePaperState } from "./thetruetrade-paper";

const NOW = 1_800_000_000_000;

class FakeStatement implements DemoD1Statement {
  constructor(
    readonly sql: string,
    readonly values: unknown[] = [],
    private readonly owner: FakeDatabase,
  ) {}

  bind(...values: unknown[]): DemoD1Statement {
    return new FakeStatement(this.sql, values, this.owner);
  }

  async first<T>(): Promise<T | null> {
    if (this.sql.includes("SELECT enabled, emergency_stop, state_json")) {
      return this.owner.initialRow as unknown as T;
    }
    if (this.sql.includes("RETURNING enabled, emergency_stop")) {
      return this.owner.leaseRow as unknown as T | null;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: [] };
  }

  async run(): Promise<unknown> {
    this.owner.runs.push({ sql: this.sql, values: this.values });
    return { success: true };
  }
}

class FakeDatabase implements DemoD1Database {
  readonly runs: { sql: string; values: unknown[] }[] = [];
  batchStatements: DemoD1Statement[][] = [];
  constructor(
    readonly initialRow: Record<string, unknown>,
    readonly leaseRow: Record<string, unknown> | null,
  ) {}

  prepare(sql: string): DemoD1Statement {
    return new FakeStatement(sql, [], this);
  }

  async batch(statements: DemoD1Statement[]): Promise<unknown[]> {
    this.batchStatements.push(statements);
    return statements.map(() => ({ success: true }));
  }
}

function row(enabled: number, state = createTheTrueTradePaperState()) {
  const day = new Date(NOW).toISOString().slice(0, 10);
  return {
    enabled,
    emergency_stop: 0,
    symbol: "BTC/USDT",
    ticker_id: "BTCUSDT-PERP",
    state_json: JSON.stringify(state),
    revision: 4,
    daily_loss_limit_pct: 2,
    day_start_balance: 10_000,
    day_start_date: day,
  };
}

function buyPressureFetch(): typeof fetch {
  return async () => new Response(JSON.stringify({
    ticker_id: "BTCUSDT-PERP",
    timestamp: NOW,
    bids: [[99.95, 20], [99.85, 20], [99.75, 20]],
    asks: [[100.05, 1], [100.15, 1], [100.25, 1]],
  }), { status: 200, headers: { "content-type": "application/json" } });
}

describe("TheTrueTrade durable demo worker", () => {
  it("records a scheduled heartbeat while the persistent demo is paused", async () => {
    const db = new FakeDatabase(row(0), null);
    let fetched = false;
    const fetcher: typeof fetch = async () => {
      fetched = true;
      throw new Error("fetch should not run while idle");
    };

    const result = await runTheTrueTradeDemoWorkerTick(db, NOW, fetcher);

    expect(result.status).toBe("idle");
    expect(fetched).toBe(false);
    expect(db.batchStatements).toHaveLength(0);
    expect(db.runs).toHaveLength(1);
    expect(db.runs[0]?.sql).toContain("last_tick_at = ?");
    expect(db.runs[0]?.values).toEqual([NOW, NOW]);
  });

  it("does not run a second tick while another worker lease is active", async () => {
    const db = new FakeDatabase(row(1, { ...createTheTrueTradePaperState(), running: true }), null);
    let fetched = false;
    const fetcher: typeof fetch = async () => {
      fetched = true;
      throw new Error("fetch should not run without a lease");
    };

    const result = await runTheTrueTradeDemoWorkerTick(db, NOW, fetcher);

    expect(result.status).toBe("busy");
    expect(fetched).toBe(false);
    expect(db.batchStatements).toHaveLength(0);
  });

  it("opens a persistent paper position after the third consecutive fresh buy-pressure snapshot", async () => {
    const prior = {
      ...createTheTrueTradePaperState(),
      running: true,
      consecutivePressure: "buy_pressure" as const,
      consecutiveCount: 2,
      lastSnapshotAt: NOW - 1,
    };
    const leaseRow = row(1, prior);
    const db = new FakeDatabase(leaseRow, leaseRow);

    const result = await runTheTrueTradeDemoWorkerTick(db, NOW, buyPressureFetch());

    expect(result.status).toBe("processed");
    expect(result.message).toContain("LONG opened");
    expect(db.batchStatements).toHaveLength(1);
    const update = db.batchStatements[0]?.[0] as FakeStatement;
    const persisted = JSON.parse(String(update.values[1])) as ReturnType<typeof createTheTrueTradePaperState>;
    expect(persisted.position?.side).toBe("long");
    expect(persisted.balance).toBe(10_000);
    expect(update.sql).toContain("lease_token = NULL");
  });
});
