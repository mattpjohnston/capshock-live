export const minute = 60_000;
export const halfHour = 30 * minute;
export const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
export const periodStart = (ms: number) => Math.floor(ms / halfHour) * halfHour;

export const periods = { "24h": 48, "7d": 336, "30d": 1440 };
export type HistoryRange = keyof typeof periods;
const archiveSource = "Elexon BMRS MID, FUELINST, INDO, BOALF and PN";
const values = [
  "price_gbp_mwh",
  "volume_mwh",
  "wind_mw",
  "gas_mw",
  "demand_mw",
  "curtailment_mwh",
  "curtailment_acceptances",
] as const;
type ValueColumn = (typeof values)[number];
export type SettlementInput = Record<ValueColumn, number | null> & {
  start_time: string;
  settlement_date: string;
  settlement_period: number;
};
export type SettlementPoint = SettlementInput & {
  curtailment_gbp: number | null;
  source: string;
  updated_at: string;
};

const fields = ["start_time", "settlement_date", "settlement_period", ...values] as const;
export const columns = [...fields, "curtailment_gbp", "source", "updated_at"] as const;
const merged = (column: ValueColumn) => `coalesce(excluded.${column}, settlement_periods.${column})`;
const wholesaleValue = (price: string, mwh: string) => `${price} * ${mwh}`;
const upsert = `
  INSERT INTO settlement_periods (${columns.join(", ")})
  SELECT ${fields.map((column) => `json_extract(value, '$.${column}')`).join(", ")},
    ${wholesaleValue("json_extract(value, '$.price_gbp_mwh')", "json_extract(value, '$.curtailment_mwh')")}, ?, ?
  FROM json_each(?) WHERE 1
  ON CONFLICT(start_time) DO UPDATE SET
    ${values.map((column) => `${column} = ${merged(column)}`).join(", ")},
    curtailment_gbp = ${wholesaleValue(merged("price_gbp_mwh"), merged("curtailment_mwh"))},
    source = excluded.source,
    updated_at = excluded.updated_at
  WHERE excluded.updated_at >= settlement_periods.updated_at
    AND (${values.map((column) => `${merged(column)} IS NOT settlement_periods.${column}`).join(" OR ")})`;

export async function storeSettlements(db: D1Database, records: SettlementInput[], now: number) {
  if (!records.length) return;
  // A failed feed leaves its last known values intact. Write only changed periods.
  const result = await db
    .prepare(upsert)
    .bind(archiveSource, new Date(now).toISOString(), JSON.stringify(records))
    .run();
  if (!result.success) throw new Error("Settlement archive write failed.");
}

export type Archive = Awaited<ReturnType<typeof history>>;
export async function history(db: D1Database, range: HistoryRange, now: number) {
  const expected = periods[range];
  const to = periodStart(now) + halfHour;
  const from = to - expected * halfHour;
  const result = await db
    .prepare(
      `SELECT ${columns.join(", ")}
       FROM settlement_periods WHERE start_time >= ? AND start_time < ? ORDER BY start_time LIMIT ?`,
    )
    .bind(iso(from), iso(to), expected)
    .all<SettlementPoint>();
  if (!result.success) throw new Error("Settlement archive read failed.");
  const points = result.results;
  return {
    range,
    points,
    available_from: points[0]?.start_time ?? null,
    available_to: points.at(-1)?.start_time ?? null,
    expected_periods: expected,
    recorded_periods: points.length,
    source: archiveSource,
    curtailment_basis:
      "SO-flagged output below notified levels across all fuels. Value uses the signed MID price for the same period.",
    window_from: iso(from),
    window_to: iso(to),
  };
}
