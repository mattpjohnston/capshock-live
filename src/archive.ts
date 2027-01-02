export const minute = 60_000;
export const halfHour = 30 * minute;
export const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
export function recordedTime(value: string) {
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value);
  const ms = Date.parse(sqlite ? value.replace(" ", "T") + "Z" : value);
  return Number.isFinite(ms) ? iso(ms) : value;
}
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
  recorded_at: string;
};

const fields = ["start_time", "settlement_date", "settlement_period", ...values] as const;
export const columns = [...fields, "curtailment_gbp", "source", "updated_at"] as const;
const insertedColumns = [...columns, "first_recorded_at"] as const;
const merged = (column: ValueColumn) => `coalesce(excluded.${column}, settlement_periods.${column})`;
const wholesaleValue = (price: string, mwh: string) => `${price} * ${mwh}`;
const priceFirstRecorded = (price: string) => `CASE WHEN ${price} IS NOT NULL THEN ? ELSE NULL END`;
const upsert = `
  INSERT INTO settlement_periods (${insertedColumns.join(", ")})
  SELECT ${fields.map((column) => `json_extract(value, '$.${column}')`).join(", ")},
    ${wholesaleValue("json_extract(value, '$.price_gbp_mwh')", "json_extract(value, '$.curtailment_mwh')")},
    ?, ?, ${priceFirstRecorded("json_extract(value, '$.price_gbp_mwh')")}
  FROM json_each(?) WHERE 1
  ON CONFLICT(start_time) DO UPDATE SET
    ${values.map((column) => `${column} = ${merged(column)}`).join(", ")},
    curtailment_gbp = ${wholesaleValue(merged("price_gbp_mwh"), merged("curtailment_mwh"))},
    source = excluded.source,
    first_recorded_at = CASE
      WHEN settlement_periods.price_gbp_mwh IS NOT NULL
        THEN coalesce(settlement_periods.first_recorded_at, settlement_periods.updated_at)
      WHEN coalesce(excluded.price_gbp_mwh, settlement_periods.price_gbp_mwh) IS NOT NULL
        THEN coalesce(excluded.first_recorded_at, excluded.updated_at)
      ELSE NULL
    END,
    updated_at = excluded.updated_at
  WHERE excluded.updated_at >= settlement_periods.updated_at
    AND (${values.map((column) => `${merged(column)} IS NOT settlement_periods.${column}`).join(" OR ")})`;

export async function storeSettlements(db: D1Database, records: SettlementInput[], now: number) {
  if (!records.length) return;
  // A failed feed leaves its last known values intact. Write only changed periods.
  const recordedAt = new Date(now).toISOString();
  const result = await db.prepare(upsert).bind(archiveSource, recordedAt, recordedAt, JSON.stringify(records)).run();
  if (!result.success) throw new Error("Settlement archive write failed.");
}

type RecordedRow = { start_time: string; recorded_at: string };
export async function recordedTimes(db: D1Database, starts: string[]) {
  if (!starts.length) return new Map<string, string>();
  const query = (time: string) =>
    `SELECT start_time, ${time} AS recorded_at
     FROM settlement_periods
     WHERE price_gbp_mwh IS NOT NULL AND start_time IN (${starts.map(() => "?").join(", ")})`;
  const read = (time: string) =>
    db
      .prepare(query(time))
      .bind(...starts)
      .all<RecordedRow>();
  let result: Awaited<ReturnType<typeof read>>;
  try {
    result = await read("coalesce(first_recorded_at, updated_at)");
  } catch {
    result = await read("updated_at");
  }
  if (!result.success) throw new Error("Settlement archive read failed.");
  return new Map(result.results.map((row) => [row.start_time, recordedTime(row.recorded_at)]));
}

export type Archive = Awaited<ReturnType<typeof history>>;
export async function history(db: D1Database, range: HistoryRange, now: number) {
  const expected = periods[range];
  const to = periodStart(now) + halfHour;
  const from = to - expected * halfHour;
  const result = await db
    .prepare(
      `SELECT ${columns.join(", ")}, coalesce(first_recorded_at, updated_at) AS recorded_at
       FROM settlement_periods WHERE start_time >= ? AND start_time < ? ORDER BY start_time LIMIT ?`,
    )
    .bind(iso(from), iso(to), expected)
    .all<SettlementPoint>();
  if (!result.success) throw new Error("Settlement archive read failed.");
  const points = result.results.map((row) => ({ ...row, recorded_at: recordedTime(row.recorded_at) }));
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
