import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";
import { database } from "./database.mjs";
import { get, mid, setup } from "./feeds.mjs";

const hour = 60 * 60 * 1000;
const now = Date.parse("2026-12-28T17:45:00Z");
const range = (db, value) => get("/api/history?range=" + value, { ALERTS: db });
const ramp = {
  bmUnit: "T_WIND-1",
  acceptanceNumber: 10,
  acceptanceTime: "2026-12-28T17:10:00Z",
  soFlag: true,
  timeFrom: "2026-12-28T17:15:00Z",
  timeTo: "2026-12-28T17:45:00Z",
  levelFrom: 70,
  levelTo: 30,
};

await test("scheduled snapshots preserve gaps and upsert complete settlement records", async (t) => {
  const db = database(t);
  const older = { ...mid, startTime: "2026-12-28T16:00:00Z", settlementPeriod: 33 };
  const quote = { ...mid };
  const demand = [{ ...quote, initialDemandOutturn: 25_052 }];
  const fuel = Array.from({ length: 6 }, (_, i) => {
    const startTime = new Date(Date.parse(mid.startTime) + i * 5 * 60_000).toISOString();
    const publishTime = new Date(Date.parse(startTime) + 5 * 60_000).toISOString();
    return Object.entries({ WIND: 40 + i, CCGT: 30, OCGT: 5 }).map(([fuelType, generation]) => ({
      startTime,
      publishTime,
      settlementDate: "2026-12-28",
      settlementPeriod: 35,
      fuelType,
      generation,
    }));
  }).flat();
  const feeds = {
    MID: [older, quote],
    FUELINST: fuel,
    BOALF: [ramp, ramp],
    outturn: demand,
  };
  setup(t, feeds);
  const env = { ALERTS: db };
  const controller = { scheduledTime: now };
  const empty = await (await range(db, "24h")).json();
  assert.equal(empty.available_from, null);
  assert.deepEqual(empty.points, []);
  assert.equal(empty.recorded_periods, 0);

  await worker.scheduled(controller, env);
  const run = await (await range(db, "24h")).json();
  assert.deepEqual(
    run.points.map((p) => p.start_time),
    ["2026-12-28T16:00:00Z", "2026-12-28T17:00:00Z"],
  );
  assert.equal(run.points[0].wind_mw, null);
  assert.equal(run.points[0].demand_mw, null);
  assert.equal(run.points[0].curtailment_mwh, null);
  const row = run.points[1];
  assert.equal(row.settlement_date, "2026-12-28");
  assert.equal(row.settlement_period, 35);
  assert.equal(row.price_gbp_mwh, 72.28);
  assert.equal(row.volume_mwh, 10);
  assert.equal(row.wind_mw, 42.5);
  assert.equal(row.gas_mw, 35);
  assert.equal(row.demand_mw, 25_052);
  assert.equal(row.curtailment_mwh, 10);
  assert.equal(row.curtailment_acceptances, 1);
  assert.equal(row.curtailment_gbp_hr, 2 * 10 * 72.28);

  const replay = { scheduledTime: now + 5 * 60_000 };
  await worker.scheduled(replay, env);
  assert.deepEqual(await (await range(db, "24h")).json(), run);
  quote.price = -4;
  fuel.length = 0;
  demand.length = 0;
  await worker.scheduled(replay, env);
  const revision = await (await range(db, "24h")).json();
  assert.equal(revision.points.length, 2);
  assert.equal(revision.points[1].price_gbp_mwh, -4);
  assert.equal(revision.points[1].wind_mw, 42.5);
  assert.equal(revision.points[1].demand_mw, 25_052);
  assert.equal(revision.points[1].curtailment_gbp_hr, null);

  for (const [value, expected] of [
    ["24h", 48],
    ["7d", 336],
    ["30d", 1440],
  ]) {
    const result = await (await range(db, value)).json();
    assert.equal(result.range, value);
    assert.equal(result.expected_periods, expected);
    assert.equal(result.recorded_periods, 2);
    assert.equal(result.available_from, older.startTime);
    assert.equal(result.available_to, mid.startTime);
    assert.equal(result.window_to, "2026-12-28T18:00:00Z");
    assert.equal(Date.parse(result.window_to) - Date.parse(result.window_from), (expected * hour) / 2);
  }
  quote.price = 100;
  await worker.scheduled({ scheduledTime: replay.scheduledTime - 1 }, env);
  assert.equal((await (await range(db, "24h")).json()).points[1].price_gbp_mwh, -4);
  assert.equal((await range(db, "7m")).status, 400);
  assert.equal((await get("/api/history")).status, 503);
});

await test("a snapshot queues settlement ingestion without waiting for storage", async (t) => {
  setup(t);
  const db = database(t);
  const work = [];
  const request = new Request("https://capshock.live/api/snapshot");
  const response = await worker.fetch(request, { ALERTS: db }, { waitUntil: (promise) => work.push(promise) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).price, 7.228);
  assert.equal(work.length, 1);
  await Promise.all(work);
  assert.equal((await (await range(db, "7d")).json()).recorded_periods, 1);
});

await test("BOALF estimate clips observed ramps, excludes upturns and classifies only registered wind", async (t) => {
  const gas = { ...ramp, bmUnit: "T_GAS-1", levelFrom: 45, levelTo: 25 };
  setup(t, {
    BOALF: [
      { ...ramp, timeFrom: "2026-12-28T17:00:00Z" },
      { ...ramp, timeFrom: "2026-12-28T17:00:00Z" },
      gas,
      { ...gas, acceptanceNumber: 11, levelFrom: 0 },
      { ...gas, acceptanceNumber: 12, soFlag: false },
      { ...gas, acceptanceNumber: 13, timeFrom: "2026-12-28T17:40:00Z", timeTo: "2026-12-28T17:55:00Z" },
    ],
    all: [
      { elexonBmUnit: "T_WIND-1", fuelType: "WIND" },
      { elexonBmUnit: "T_GAS-1", fuelType: "CCGT" },
    ],
  });
  const { turnDown } = await (await get("/api/snapshot")).json();
  assert.equal(turnDown.from, "2026-12-28T17:15:00Z");
  assert.equal(turnDown.to, "2026-12-28T17:45:00Z");
  assert.equal(turnDown.acceptances, 3);
  assert.equal(turnDown.windMwh, 20);
  assert.equal(turnDown.windGbpHr, 20 * 72.28 * 2);
  assert.ok(Math.abs(turnDown.mwh - (20 + 10 + 20 / 12)) < 1e-10);
  assert.equal(turnDown.benchmark, "latest-mid");
  assert.equal(turnDown.benchmarkGbpMwh, 72.28);
  assert.equal(turnDown.benchmarkAt, mid.startTime);
  assert.equal(turnDown.gbpHr, turnDown.mwh * 72.28 * 2);
});

await test("unclassified ramps keep the all-fuel estimate and use a labelled fallback for negative MID", async (t) => {
  const previous = { ...mid, startTime: "2026-12-28T16:00:00Z", settlementPeriod: 33 };
  const quotes = [previous, { ...mid, price: -5 }];
  setup(t, { BOALF: [ramp], MID: quotes });
  let { turnDown } = await (await get("/api/snapshot")).json();
  assert.equal(turnDown.mwh, 20);
  assert.equal(turnDown.windMwh, null);
  assert.equal(turnDown.windGbpHr, null);
  assert.equal(turnDown.benchmark, "last-positive-mid");
  assert.equal(turnDown.benchmarkAt, previous.startTime);
  quotes.shift();
  ({ turnDown } = await (await get("/api/snapshot")).json());
  assert.equal(turnDown.benchmark, "ofgem-retail");
  assert.equal(turnDown.benchmarkGbpMwh, 326.9);
  assert.equal(turnDown.benchmarkAt, null);
});
