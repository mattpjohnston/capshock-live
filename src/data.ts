import { heldEnergy, instructions, notifications } from "./curtailment.ts";
import { unitId } from "./wind-farms.ts";
import {
  halfHour,
  iso,
  minute,
  periodStart,
  recordedTimes,
  storeSettlements,
  type SettlementInput,
} from "./archive.ts";

// GB average Direct Debit electricity unit rate, Ofgem, Jan to Mar 2027.
const cap = 32.69;
const capEndsOn = "2027-03-31";
const lastDay = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(Date.parse(capEndsOn));
export const capExpiry = `The January Ofgem cap ended on ${lastDay}.`;
export const source =
  "https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges";
const elexon = "https://data.elexon.co.uk/bmrs/api/v1/";
const neso = "https://api.carbonintensity.org.uk/";
const day = 24 * 60 * minute;
const gbDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.filter(object) : [];
}
function data(value: unknown) {
  return object(value) ? rows(value["data"])[0] : undefined;
}
function recent(value: unknown, now: number, minutes: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z$/.test(value)) return false;
  const age = now - Date.parse(value);
  return age >= 0 && age < minutes * minute;
}
function numeric(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

async function read(url: string, cf?: RequestInitCfProperties, rejected: unknown = null): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: "error", ...(cf && { cf }) });
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 400 || response.status === 404 ? rejected : null;
    }
    return await response.json();
  } catch {
    return null;
  }
}

function settlementDate(row: Record<string, unknown>, start: number) {
  const date = row["settlementDate"];
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : gbDate.format(start);
}

function market(value: unknown, now: number) {
  const prices = new Map<
    string,
    {
      start: string;
      period: number;
      date: string;
      gbpMwh: number;
      penceKwh: number;
      volumeMwh: number;
      recordedAt: string;
    }
  >();
  for (const row of rows(value)) {
    const start = row["startTime"],
      price = row["price"],
      period = row["settlementPeriod"],
      volume = row["volume"];
    if (
      row["dataProvider"] !== "APXMIDP" ||
      !numeric(volume) ||
      volume <= 0 ||
      !numeric(price) ||
      !numeric(period) ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > 50 ||
      !recent(start, now, 26 * 60)
    )
      continue;
    const ms = Date.parse(start);
    if (ms % halfHour !== 0) continue;
    const canonical = iso(ms);
    prices.set(canonical, {
      start: canonical,
      period,
      date: settlementDate(row, ms),
      gbpMwh: price,
      penceKwh: Number((price / 10).toFixed(3)),
      volumeMwh: volume,
      recordedAt: iso(now),
    });
  }
  return [...prices.values()].toSorted((a, b) => a.start.localeCompare(b.start));
}

function generation(value: unknown, now: number) {
  const samples = rows(value);
  let time = "";
  for (const row of samples) {
    const published = row["publishTime"];
    if (recent(published, now, 20) && published > time) time = published;
  }
  if (!time) return null;
  const fuels = new Map<string, number>();
  for (const row of samples) {
    if (row["publishTime"] !== time) continue;
    const fuel = row["fuelType"],
      mw = row["generation"];
    if (typeof fuel !== "string" || !numeric(mw)) return null;
    fuels.set(fuel, Math.max(0, mw));
  }
  if (!fuels.has("WIND") || !fuels.has("CCGT") || !fuels.has("NUCLEAR")) return null;
  const totals = { Wind: 0, Gas: 0, Nuclear: 0, Interconnectors: 0, Other: 0 };
  for (const [key, mw] of fuels) {
    if (key === "WIND") totals.Wind += mw;
    else if (key === "CCGT" || key === "OCGT") totals.Gas += mw;
    else if (key === "NUCLEAR") totals.Nuclear += mw;
    else if (key.startsWith("INT")) totals.Interconnectors += mw;
    else totals.Other += mw;
  }
  const total = Object.values(totals).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return { time, total, mix: Object.entries(totals).map(([name, mw]) => ({ name, mw, percent: (100 * mw) / total })) };
}

function acceptances(accepted: NonNullable<ReturnType<typeof instructions>>, now: number) {
  const actions = new Map<string, { unit: string; number: number; time: string }>();
  for (const { flagged, unit, at, number, from, to } of accepted) {
    if (flagged && from < now && to > now - halfHour) actions.set(unit + "-" + number, { unit, number, time: iso(at) });
  }
  return [...actions.values()].toSorted((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

function carbonReading(value: unknown, now: number) {
  const entry = data(value),
    time = entry?.["from"],
    reading = entry?.["intensity"];
  const actual = object(reading) && reading["actual"];
  if (!recent(time, now, 90) || !numeric(actual)) return null;
  const end = entry?.["to"];
  const periodEnd = Date.parse(time) + halfHour;
  const to = typeof end === "string" && Date.parse(end) === periodEnd ? iso(periodEnd) : null;
  const index = object(reading) && reading["index"];
  const rating = typeof index === "string" && /^(very low|low|moderate|high|very high)$/.test(index) ? index : null;
  return { time, to, actual, index: rating };
}

function region(
  row: Record<string, unknown>,
  reading: Record<string, unknown> | undefined,
  time: unknown,
  now: number,
) {
  const name = row["shortname"],
    dno = row["dnoregion"],
    intensity = reading?.["intensity"];
  const forecast = object(intensity) && intensity["forecast"];
  const mix = rows(reading?.["generationmix"]).flatMap((item) => {
    const fuel = item["fuel"],
      percent = item["perc"];
    return typeof fuel === "string" && numeric(percent) && percent >= 0 && percent <= 100 ? [{ fuel, percent }] : [];
  });
  if (
    typeof name !== "string" ||
    typeof dno !== "string" ||
    !numeric(forecast) ||
    !recent(time, now, 90) ||
    !mix.length
  )
    return null;
  return { name, dno, forecast, mix, time };
}
export async function lookup(postcode: string) {
  const value = await read(neso + "regional/postcode/" + postcode, undefined, { data: [] });
  if (object(value) && Array.isArray(value["data"]) && !value["data"].length) return { regionid: null };
  const row = data(value);
  const id = row?.["regionid"];
  if (!row || !numeric(id) || !Number.isInteger(id) || id < 1 || id > 14) return null;
  const reading = data(row);
  return {
    regionid: id,
    ...(region(row, reading, reading?.["from"], Date.now()) ?? { forecast: null, mix: [], time: null }),
  };
}

function readGrid(now: number) {
  const stream = (name: string, from: number) =>
    read(elexon + "datasets/" + name + "/stream?from=" + iso(from) + "&to=" + iso(now) + "&format=json");
  return Promise.all([stream("MID", periodStart(now) - day), read(elexon + "datasets/FUELINST/stream?format=json")]);
}

function settlementPeriod(start: number) {
  const date = gbDate.format(start);
  // British local midnight can be the previous UTC day. Count elapsed half hours across DST.
  const midnight = Date.parse(date + "T00:00:00Z");
  const first = gbDate.format(midnight - 60 * minute) === date ? midnight - 60 * minute : midnight;
  return { date, number: (start - first) / halfHour + 1 };
}

async function curtailment(now: number, withArchive: boolean, withReference: boolean) {
  const end = periodStart(now);
  const from = withArchive ? end - 2 * halfHour : periodStart(now - halfHour);
  const to = withReference && now > end ? end + halfHour : end;
  const starts = Array.from({ length: (to - from) / halfHour }, (_, i) => from + i * halfHour);
  const periods = await Promise.all(
    starts.map(async (start) => {
      const { date, number } = settlementPeriod(start);
      const query = new URLSearchParams({ settlementDate: date, settlementPeriod: String(number) });
      // The BOALF stream filters segment starts. The settlement view also returns earlier segments that overlap.
      const value = await read(elexon + "balancing/acceptances/all?" + query.toString(), {
        cacheEverything: true,
        cacheTtl: 30,
      });
      const payload = object(value) && value["data"];
      const raw = Array.isArray(payload) && payload.every(object) ? payload : null;
      return { start, query, raw, accepted: raw ? instructions(raw, now) : null };
    }),
  );
  const live = periods.filter(({ start }) => start + halfHour > now - halfHour);
  const liveAccepted = live.every(({ accepted }) => accepted)
    ? instructions(
        live.flatMap(({ raw }) => raw ?? []),
        now,
      )
    : null;
  const [reference, ...planned] = await Promise.all([
    withReference && liveAccepted?.some((item) => item.flagged && item.from < now && item.to > now - halfHour)
      ? read(elexon + "reference/bmunits/all", { cacheEverything: true, cacheTtl: 3600 })
      : [],
    ...periods.map(async ({ start, query, accepted }) => {
      const units = new Set(
        accepted
          ?.filter((item) => item.flagged && item.from < Math.min(start + halfHour, now) && item.to > start)
          .map(({ unit }) => unit),
      );
      if (!units.size) return { start, accepted, plans: [] };
      query.set("dataset", "PN");
      // Keep the request bounded even when hundreds of units have instructions.
      if (units.size <= 40) for (const unit of [...units].toSorted()) query.append("bmUnit", unit);
      const response = await read(elexon + "balancing/physical/all?" + query.toString(), {
        cacheEverything: true,
        cacheTtl: 60,
      });
      const plans = object(response)
        ? rows(response["data"]).filter((row) => {
            const unit = unitId(row);
            return unit && units.has(unit);
          })
        : [];
      return { start, accepted, plans };
    }),
  ]);
  const units = new Map<string, { name: string | null; fuel: string | null }>();
  for (const row of rows(reference)) {
    const unit = unitId(row);
    const fuel = row["fuelType"];
    const name = row["bmUnitName"];
    if (typeof unit === "string")
      units.set(unit, {
        name:
          typeof name === "string" && name.trim() && name !== unit
            ? name
                .replace(/\bOWF\s*(\d+)/i, "offshore wind farm, unit $1")
                .replace(/\bWF\s*(\d+)/i, "wind farm, unit $1")
                .replace(/\bWindfarm\b/gi, "wind farm")
                .replace(/\bBMU[- ]?(\d+)\b/g, "unit $1")
            : null,
        fuel: typeof fuel === "string" && fuel.trim() ? fuel : null,
      });
  }
  return {
    archived: new Map(planned.map(({ start, accepted, plans }) => [start, { accepted, plans }])),
    live: liveAccepted
      ? {
          accepted: liveAccepted,
          planned: notifications(
            planned.flatMap(({ start, plans }) => (start + halfHour > now - halfHour ? plans : [])),
          ),
          units,
        }
      : null,
    constraints: liveAccepted ? acceptances(liveAccepted, now) : null,
  };
}

function turnDown(
  grid: Awaited<ReturnType<typeof curtailment>>["live"],
  benchmark: ReturnType<typeof market>[number] | null,
  now: number,
) {
  if (!grid) return null;
  const from = now - halfHour;
  const totals = heldEnergy(grid.accepted, grid.planned, grid.units, from, now);
  return {
    ...totals,
    sampleAt: totals.sampleAt ? iso(totals.sampleAt) : null,
    gbp: totals.mwh === null || !benchmark ? null : totals.mwh * benchmark.gbpMwh,
    windGbp: totals.windMwh === null || !benchmark ? null : totals.windMwh * benchmark.gbpMwh,
    benchmarkGbpMwh: benchmark?.gbpMwh ?? null,
    benchmarkAt: benchmark?.start ?? null,
    from: iso(from),
    to: iso(now),
  };
}

type ParsedGrid = {
  prices: ReturnType<typeof market>;
  fuel: unknown;
  curtailment: Awaited<ReturnType<typeof curtailment>>;
};
function recordedPeriods(grid: ParsedGrid, demand: unknown, now: number) {
  const records = new Map<number, SettlementInput>();
  const seed = (start: number, date: string, period: number) => {
    let record = records.get(start);
    if (!record) {
      record = {
        start_time: iso(start),
        settlement_date: date,
        settlement_period: period,
        price_gbp_mwh: null,
        volume_mwh: null,
        wind_mw: null,
        gas_mw: null,
        demand_mw: null,
        curtailment_mwh: null,
        curtailment_acceptances: null,
      };
      records.set(start, record);
    }
    return record;
  };

  for (const quote of grid.prices) {
    const record = seed(Date.parse(quote.start), quote.date, quote.period);
    record.price_gbp_mwh = quote.gbpMwh;
    record.volume_mwh = quote.volumeMwh;
  }

  const samples = new Map<
    number,
    { period: number; date: string; fuels: Map<string, { mw: number; published: number }> }
  >();
  for (const row of rows(grid.fuel)) {
    const start = row["startTime"],
      published = row["publishTime"],
      period = row["settlementPeriod"],
      fuel = row["fuelType"],
      mw = row["generation"];
    if (
      !recent(start, now, 26 * 60) ||
      !recent(published, now, 26 * 60) ||
      !numeric(period) ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > 50 ||
      typeof fuel !== "string" ||
      !["WIND", "CCGT", "OCGT"].includes(fuel) ||
      !numeric(mw)
    )
      continue;
    const ms = Date.parse(start);
    if (ms % (5 * minute) !== 0 || periodStart(ms) + halfHour > now) continue;
    let sample = samples.get(ms);
    if (!sample) {
      sample = { period, date: settlementDate(row, ms), fuels: new Map() };
      samples.set(ms, sample);
    }
    const publishMs = Date.parse(published);
    if ((sample.fuels.get(fuel)?.published ?? 0) <= publishMs) {
      sample.fuels.set(fuel, { mw: Math.max(0, mw), published: publishMs });
    }
  }
  for (const [start, sample] of samples) {
    if (start % halfHour !== 0) continue;
    let wind = 0,
      gas = 0,
      windCount = 0,
      gasCount = 0;
    for (let offset = 0; offset < halfHour; offset += 5 * minute) {
      const fuels = samples.get(start + offset)?.fuels;
      const w = fuels?.get("WIND"),
        ccgt = fuels?.get("CCGT"),
        ocgt = fuels?.get("OCGT");
      if (w) {
        wind += w.mw;
        windCount++;
      }
      if (ccgt && ocgt) {
        gas += ccgt.mw + ocgt.mw;
        gasCount++;
      }
    }
    if (windCount < 6 && gasCount < 6) continue;
    const record = seed(start, sample.date, sample.period);
    if (windCount === 6) record.wind_mw = wind / 6;
    if (gasCount === 6) record.gas_mw = gas / 6;
  }

  for (const row of rows(demand)) {
    const start = row["startTime"],
      period = row["settlementPeriod"],
      mw = row["initialDemandOutturn"];
    if (
      !recent(start, now, 26 * 60) ||
      !numeric(period) ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > 50 ||
      !numeric(mw) ||
      mw < 0
    )
      continue;
    const ms = Date.parse(start);
    if (ms % halfHour === 0 && ms + halfHour <= now) seed(ms, settlementDate(row, ms), period).demand_mw = mw;
  }

  const end = periodStart(now);
  for (const [start, record] of records) {
    const period = grid.curtailment.archived.get(start);
    if (!period?.accepted || start >= end) continue;
    const down = heldEnergy(period.accepted, notifications(period.plans), new Map(), start, start + halfHour);
    if (down.partial) continue;
    record.curtailment_mwh = down.mwh;
    record.curtailment_acceptances = down.acceptances;
  }
  return [...records.values()];
}

async function archiveGrid(db: D1Database, grid: ParsedGrid, now: number) {
  const demand = await read(
    elexon +
      "demand/outturn/stream?settlementDateFrom=" +
      gbDate.format(now - day) +
      "&settlementDateTo=" +
      gbDate.format(now) +
      "&format=json",
  );
  await storeSettlements(db, recordedPeriods(grid, demand, now), now);
}

export async function collectArchive(db: D1Database, now: number) {
  const [[mid, fuel], plan] = await Promise.all([readGrid(now), curtailment(now, true, false)]);
  await archiveGrid(db, { prices: market(mid, now), fuel, curtailment: plan }, now);
}

async function collect(now: number, ctx?: ExecutionContext, db?: D1Database) {
  const midnight = Date.parse(iso(now).slice(0, 10) + "T00:00:00Z");
  const [[mid, fuel], carbon, areas, plan] = await Promise.all([
    readGrid(now),
    read(neso + "intensity"),
    read(neso + "regional"),
    curtailment(now, Boolean(ctx && db), true),
  ]);
  const settlements = market(mid, now);
  if (db && settlements.length) {
    const times = await recordedTimes(
      db,
      settlements.map((quote) => quote.start),
    ).catch(() => new Map<string, string>());
    for (const quote of settlements) quote.recordedAt = times.get(quote.start) ?? quote.recordedAt;
  }
  if (ctx && db) {
    ctx.waitUntil(
      archiveGrid(db, { prices: settlements, fuel, curtailment: plan }, now).catch(() => {
        console.warn("Settlement archive update failed.");
      }),
    );
  }
  const latest = settlements.at(-1);
  const current = latest && recent(latest.start, now, 90) ? latest : null;
  const price = current?.penceKwh ?? null;
  const capExpired = gbDate.format(now) > capEndsOn;
  const national = data(areas);
  const regions = rows(national?.["regions"]).flatMap((row) => {
    const id = row["regionid"];
    if (!numeric(id) || id < 1 || id > 14) return [];
    const area = region(row, row, national?.["from"], now);
    return area ? [{ ...area, regionid: id }] : [];
  });
  return {
    at: iso(now),
    cap,
    capEndsOn,
    capExpired,
    price,
    current,
    deltaPercent: price === null || capExpired ? null : (100 * (price - cap)) / cap,
    prices: settlements.filter((p) => Date.parse(p.start) >= midnight),
    rollingPrices: settlements.filter((p) => Date.parse(p.start) > periodStart(now) - day),
    fuel: generation(fuel, now),
    constraints: plan.constraints,
    turnDown: turnDown(plan.live, current, now),
    carbon: carbonReading(carbon, now),
    regions,
  };
}
export type Snapshot = Awaited<ReturnType<typeof collect>>;

export async function snapshot(origin: string, ctx?: ExecutionContext, db?: D1Database): Promise<Snapshot> {
  const now = Date.now();
  const cache = typeof caches === "undefined" ? null : caches.default;
  const key = origin + "/api/snapshot?wave=5&minute=" + Math.floor(now / minute);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit.json<Snapshot>();
  const result = await collect(now, ctx, db);
  if (
    cache &&
    ctx &&
    result.regions.length &&
    result.fuel &&
    result.constraints &&
    result.carbon &&
    result.price !== null
  ) {
    ctx.waitUntil(cache.put(key, Response.json(result, { headers: { "Cache-Control": "public, max-age=60" } })));
  }
  return result;
}

export function csv(s: Snapshot) {
  const byTime = s.rollingPrices.map((p) => [
    "MID",
    p.start,
    p.period,
    p.gbpMwh,
    p.penceKwh,
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const fuel = s.fuel?.mix.map((m) => ["FUELINST", s.fuel?.time, "", "", "", m.name, m.mw, "", "", "", "", ""]) ?? [];
  const value = s.turnDown;
  const estimates = value
    ? [
        ["All fuels", value.mwh, value.gbp, value.partial],
        ["Identified wind", value.windMwh, value.windGbp, value.windPartial],
      ].map(([name, mwh, gbp, partial]) => [
        "BOALF/PN",
        value.from,
        "",
        value.benchmarkGbpMwh,
        "",
        name,
        "",
        value.to,
        mwh,
        gbp,
        value.benchmarkAt,
        partial,
      ])
    : [];
  return (
    [
      [
        "dataset",
        "time_utc",
        "settlement_period",
        "gbp_mwh",
        "p_kwh",
        "source",
        "mw",
        "to_utc",
        "curtailment_mwh",
        "curtailment_gbp",
        "benchmark_time_utc",
        "partial",
      ],
      ...byTime,
      ...fuel,
      ...estimates,
    ]
      .map((row) => row.join(","))
      .join("\r\n") + "\r\n"
  );
}
