// GB average Direct Debit electricity unit rate, Ofgem, Jan to Mar 2027.
export const cap = 32.69;
export const source =
  "https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges";
const elexon = "https://data.elexon.co.uk/bmrs/api/v1/datasets/";
const neso = "https://api.carbonintensity.org.uk/";
const minute = 60_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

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

async function read(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return await response.json();
  } catch {
    return null;
  }
}

function market(value: unknown, now: number) {
  return rows(value)
    .flatMap((row) => {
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
        !recent(start, now, 26 * 60)
      )
        return [];
      return [{ start, period, gbpMwh: price, penceKwh: Number((price / 10).toFixed(3)) }];
    })
    .toSorted((a, b) => Date.parse(a.start) - Date.parse(b.start));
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
  if (!row) return null;
  const reading = data(row);
  return region(row, reading, reading?.["from"], Date.now());
}

async function collect(now: number) {
  const day = iso(now).slice(0, 10);
  const midnight = Date.parse(day + "T00:00:00Z");
  const stream = (name: string, from: number) =>
    read(elexon + name + "/stream?from=" + iso(from) + "&to=" + iso(now) + "&format=json");
  const [mid, fuel, actions, carbon, areas] = await Promise.all([
    stream("MID", Math.min(midnight, now - 90 * minute)),
    read(elexon + "FUELINST/stream?format=json"),
    stream("BOALF", now - 30 * minute),
    read(neso + "intensity"),
    read(neso + "regional"),
  ]);
  const settlements = market(mid, now);
  const latest = settlements.at(-1);
  const current = latest && recent(latest.start, now, 90) ? latest : null;
  const price = current?.penceKwh ?? null;
  const national = data(areas);
  const regions = rows(national?.["regions"]).flatMap((row) => {
    const id = row["regionid"];
    if (!numeric(id) || id < 1 || id > 14) return [];
    const area = region(row, row, national?.["from"], now);
    return area ? [area] : [];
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
    carbon: carbonReading(carbon, now),
    regions,
  };
}
export type Snapshot = Awaited<ReturnType<typeof collect>>;

export async function snapshot(origin: string, ctx?: ExecutionContext): Promise<Snapshot> {
  const now = Date.now();
  const cache = typeof caches === "undefined" ? null : caches.default;
  const key = origin + "/api/snapshot?minute=" + Math.floor(now / minute);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit.json<Snapshot>();
  const result = await collect(now);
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
