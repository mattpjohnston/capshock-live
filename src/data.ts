import { halfHour, iso, minute, periodStart, storeSettlements, type SettlementInput } from "./archive.ts";

// GB average Direct Debit electricity unit rate, Ofgem, Jan to Mar 2027.
export const cap = 32.69;
export const source =
  "https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges";
const elexon = "https://data.elexon.co.uk/bmrs/api/v1/";
const neso = "https://api.carbonintensity.org.uk/";
const day = 24 * 60 * minute;
const gridLookback = 2 * 60 * minute;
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

async function read(url: string, cf?: RequestInitCfProperties): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: "error", ...(cf && { cf }) });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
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

function acceptances(value: unknown, now: number) {
  if (!Array.isArray(value)) return null;
  const actions = new Map<string, { unit: string; number: number; time: string }>();
  for (const row of value) {
    if (!object(row) || typeof row["soFlag"] !== "boolean") return null;
    if (!row["soFlag"]) continue;
    const unit = row["bmUnit"],
      number = row["acceptanceNumber"],
      time = row["acceptanceTime"];
    if (typeof unit !== "string" || !numeric(number) || typeof time !== "string") return null;
    if (recent(time, now, 30)) actions.set(unit + "-" + number, { unit, number, time });
  }
  return [...actions.values()].toSorted((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

function carbonReading(value: unknown, now: number) {
  const entry = data(value),
    time = entry?.["from"],
    reading = entry?.["intensity"];
  const actual = object(reading) && reading["actual"];
  return recent(time, now, 90) && numeric(actual) ? { time, actual } : null;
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
  const row = data(await read(neso + "regional/postcode/" + postcode));
  if (!row || typeof row["shortname"] !== "string" || typeof row["dnoregion"] !== "string") return null;
  const reading = data(row);
  const id = row["regionid"];
  return {
    name: row["shortname"],
    dno: row["dnoregion"],
    regionid: numeric(id) && Number.isInteger(id) && id >= 1 && id <= 14 ? id : null,
    ...(region(row, reading, reading?.["from"], Date.now()) ?? { forecast: null, mix: [], time: null }),
  };
}

function readGrid(now: number) {
  const stream = (name: string, from: number) =>
    read(elexon + "datasets/" + name + "/stream?from=" + iso(from) + "&to=" + iso(now) + "&format=json");
  return Promise.all([
    stream("MID", periodStart(now) - day),
    read(elexon + "datasets/FUELINST/stream?format=json"),
    stream("BOALF", periodStart(now) - gridLookback),
  ]);
}

type Ramp = { id: string; unit: string; from: number; to: number; drop: number };
function ramps(value: unknown, now: number) {
  if (!Array.isArray(value)) return null;
  const segments = new Map<string, Ramp>();
  for (const row of value) {
    if (!object(row) || typeof row["soFlag"] !== "boolean") return null;
    if (!row["soFlag"]) continue;
    const unit = row["bmUnit"];
    const number = row["acceptanceNumber"];
    const time = row["acceptanceTime"];
    const from = row["timeFrom"];
    const to = row["timeTo"];
    const a = row["levelFrom"];
    const b = row["levelTo"];
    if (
      typeof unit !== "string" ||
      !numeric(number) ||
      typeof time !== "string" ||
      !Number.isFinite(Date.parse(time)) ||
      typeof from !== "string" ||
      typeof to !== "string" ||
      !numeric(a) ||
      !numeric(b)
    )
      return null;
    if (Date.parse(time) > now) continue;
    const start = Date.parse(from);
    const end = Date.parse(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    if (end === start) continue;
    const id = unit + ":" + number + ":" + time;
    const key = id + ":" + start + ":" + end;
    const prior = segments.get(key);
    const drop = Math.max(0, a - b);
    // Repeated copies of one ramp agree. A conflicting record cannot support an estimate.
    if (prior && prior.drop !== drop) return null;
    segments.set(key, { id, unit, from: start, to: end, drop });
  }
  return [...segments.values()].filter((item) => item.drop > 0);
}

function downEnergy(segments: Ramp[], from: number, to: number, wind?: Set<string>) {
  const ids = new Set<string>();
  let mwh = 0;
  for (const r of segments) {
    const duration = Math.min(r.to, to) - Math.max(r.from, from);
    if (duration <= 0 || (wind && !wind.has(r.unit))) continue;
    // BOALF is an acceptance profile. MW drop times hours is a proxy, not metered lost energy.
    mwh += (r.drop * duration) / (60 * minute);
    ids.add(r.id);
  }
  return { mwh, acceptances: ids.size };
}

async function turnDown(segments: Ramp[] | null, prices: ReturnType<typeof market>, now: number) {
  if (!segments) return null;
  const from = now - halfHour;
  const active = segments.filter((r) => r.from < now && r.to > from);
  const totals = downEnergy(active, from, now);
  const reference = active.length
    ? await read(elexon + "reference/bmunits/all", { cacheEverything: true, cacheTtl: 3600 })
    : [];
  const fuels = new Map<string, string>();
  for (const row of rows(reference)) {
    const unit = row["elexonBmUnit"];
    const fuel = row["fuelType"];
    if (typeof unit === "string" && typeof fuel === "string") fuels.set(unit, fuel);
  }
  const wind = new Set(active.filter(({ unit }) => fuels.get(unit) === "WIND").map(({ unit }) => unit));
  const complete = active.every(({ unit }) => fuels.has(unit));
  const last = prices.at(-1);
  const latestPositive = last && last.gbpMwh > 0 && recent(last.start, now, 90) ? last : null;
  const benchmark = latestPositive ?? prices.findLast((p) => p.gbpMwh > 0);
  const benchmarkGbpMwh = benchmark?.gbpMwh ?? cap * 10;
  const windMwh = complete || wind.size > 0 ? downEnergy(active, from, now, wind).mwh : null;
  return {
    ...totals,
    windMwh,
    windGbpHr: windMwh === null ? null : windMwh * 2 * benchmarkGbpMwh,
    gbpHr: totals.mwh * 2 * benchmarkGbpMwh,
    benchmarkGbpMwh,
    benchmark: latestPositive ? "latest-mid" : benchmark ? "last-positive-mid" : "ofgem-retail",
    benchmarkAt: benchmark?.start ?? null,
    from: iso(from),
    to: iso(now),
  };
}

type ParsedGrid = {
  prices: ReturnType<typeof market>;
  fuel: unknown;
  segments: Ramp[] | null;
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
  // The stream filters by segment start. Leave a buffer before the first archived half-hour
  // to include ramps which started earlier and overlap it.
  for (const [start, record] of records) {
    if (!grid.segments || start < end - 2 * halfHour || start >= end) continue;
    const down = downEnergy(grid.segments, start, start + halfHour);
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
  const [mid, fuel, actions] = await readGrid(now);
  await archiveGrid(db, { prices: market(mid, now), fuel, segments: ramps(actions, now) }, now);
}

async function collect(now: number, ctx?: ExecutionContext, db?: D1Database) {
  const midnight = Date.parse(iso(now).slice(0, 10) + "T00:00:00Z");
  const [[mid, fuel, actions], carbon, areas] = await Promise.all([
    readGrid(now),
    read(neso + "intensity"),
    read(neso + "regional"),
  ]);
  const settlements = market(mid, now);
  const segments = ramps(actions, now);
  if (ctx && db) {
    ctx.waitUntil(
      archiveGrid(db, { prices: settlements, fuel, segments }, now).catch(() => {
        console.warn("Settlement archive update failed.");
      }),
    );
  }
  const latest = settlements.at(-1);
  const current = latest && recent(latest.start, now, 90) ? latest : null;
  const price = current?.penceKwh ?? null;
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
    price,
    current,
    deltaPercent: price === null ? null : (100 * (price - cap)) / cap,
    prices: settlements.filter((p) => Date.parse(p.start) >= midnight),
    fuel: generation(fuel, now),
    constraints: acceptances(actions, now),
    turnDown: await turnDown(segments, settlements, now),
    carbon: carbonReading(carbon, now),
    regions,
  };
}
export type Snapshot = Awaited<ReturnType<typeof collect>>;

export async function snapshot(origin: string, ctx?: ExecutionContext, db?: D1Database): Promise<Snapshot> {
  const now = Date.now();
  const cache = typeof caches === "undefined" ? null : caches.default;
  const key = origin + "/api/snapshot?wave=1&minute=" + Math.floor(now / minute);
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
  const byTime = s.prices.map((p) => ["MID", p.start, p.period, p.gbpMwh, p.penceKwh, "", ""]);
  const fuel = s.fuel?.mix.map((m) => ["FUELINST", s.fuel?.time, "", "", "", m.name, m.mw]) ?? [];
  return (
    [["dataset", "time_utc", "settlement_period", "gbp_mwh", "p_kwh", "source", "mw"], ...byTime, ...fuel]
      .map((row) => row.join(","))
      .join("\r\n") + "\r\n"
  );
}
