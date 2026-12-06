export type DailyRiskBaseline = { dayKey: string; dayStartEquity: number };

/** Reset the daily-loss baseline at the first observed UTC calendar-day change. */
export function rollDailyRiskBaseline(
  baseline: DailyRiskBaseline,
  now: number,
  currentEquity: number,
): DailyRiskBaseline {
  if (!Number.isFinite(now) || now < 0 || now > 8_640_000_000_000_000 || !Number.isFinite(currentEquity) || currentEquity <= 0) {
    return baseline;
  }
  const dayKey = new Date(now).toISOString().slice(0, 10);
  if (dayKey === baseline.dayKey) return baseline;
  return { dayKey, dayStartEquity: currentEquity };
}
