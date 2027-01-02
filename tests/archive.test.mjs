import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { recordedTimes } from "../src/archive.ts";
import { heldEnergy, instructions, notifications } from "../src/curtailment.ts";
import { database } from "./database.mjs";
import { get, mid, setup, worker } from "./feeds.mjs";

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
  levelFrom: 12,
  levelTo: 12,
};

const plan = {
  bmUnit: ramp.bmUnit,
  timeFrom: "2026-12-28T17:00:00Z",
  timeTo: "2026-12-28T18:00:00Z",
  levelFrom: 107,
  levelTo: 107,
};
const register = [{ elexonBmUnit: ramp.bmUnit, bmUnitName: "Viking Energy Windfarm BMU-1", fuelType: "WIND" }];

await test("the PN migration clears invalid ramp estimates without losing settlements", () => {
  const db = new DatabaseSync(":memory:");
  const run = (filename) => db.exec(readFileSync(new URL("../migrations/" + filename, import.meta.url), "utf8"));
  try {
    run("0002_wave1.sql");
    db.exec(`INSERT INTO settlement_periods(start_time, settlement_date, settlement_period,
      price_gbp_mwh, wind_mw, curtailment_mwh, curtailment_gbp_hr, curtailment_acceptances, source, updated_at)
      VALUES ('2026-12-28T17:00:00Z', '2026-12-28', 35, 72.28, 42.5, 10, 1445.60, 1, 'Elexon', CURRENT_TIMESTAMP)`);
    run("0003_curtailment.sql");
    assert.deepEqual(
      {
        ...db
          .prepare(
            "SELECT price_gbp_mwh, wind_mw, curtailment_mwh, curtailment_gbp_hr, curtailment_gbp, curtailment_acceptances FROM settlement_periods",
          )
          .get(),
      },
      {
        price_gbp_mwh: 72.28,
        wind_mw: 42.5,
        curtailment_mwh: null,
        curtailment_gbp_hr: null,
        curtailment_gbp: null,
        curtailment_acceptances: null,
      },
    );
  } finally {
    db.close();
  }
});

await test("the recorded-at migration backfills priced rows only", () => {
  const db = new DatabaseSync(":memory:");
  const run = (filename) => db.exec(readFileSync(new URL("../migrations/" + filename, import.meta.url), "utf8"));
  try {
    run("0002_wave1.sql");
    db.exec(`INSERT INTO settlement_periods(start_time, settlement_date, settlement_period,
      price_gbp_mwh, source, updated_at)
      VALUES
        ('2026-12-28T17:00:00Z', '2026-12-28', 35, 72.28, 'Elexon BMRS', '2026-12-28T17:45:02.001Z'),
        ('2026-12-28T17:30:00Z', '2026-12-28', 36, NULL, 'Elexon BMRS', '2026-12-28T17:45:03.001Z')`);
    run("0003_curtailment.sql");
    run("0004_recorded_at.sql");
    assert.deepEqual(
      db
        .prepare("SELECT first_recorded_at FROM settlement_periods ORDER BY start_time")
        .all()
        .map((row) => row.first_recorded_at),
      ["2026-12-28T17:45:02.001Z", null],
    );
  } finally {
    db.close();
  }
});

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
    physical: { data: [plan] },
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
  assert.equal(row.curtailment_mwh, 23.75);
  assert.equal(row.curtailment_acceptances, 1);
  assert.equal(row.curtailment_gbp, 23.75 * 72.28);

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
  assert.equal(revision.points[1].curtailment_gbp, 23.75 * -4);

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

await test("a row stored before its price does not keep a non-price recorded time", async (t) => {
  const quote = { ...mid };
  const prices = [];
  setup(t, {
    MID: prices,
    FUELINST: null,
    BOALF: null,
    outturn: [{ ...quote, initialDemandOutturn: 25_052 }],
  });
  const db = database(t);
  const env = { ALERTS: db };
  const scheduled = (time) => worker.scheduled({ scheduledTime: time }, env);
  const point = async () => (await (await range(db, "24h")).json()).points[0];
  await scheduled(now);
  assert.equal((await point()).price_gbp_mwh, null);
  assert.equal((await point()).recorded_at, null);
  assert.equal(
    db.prepare("SELECT first_recorded_at FROM settlement_periods WHERE start_time = ?").bind(mid.startTime).first()
      ?.first_recorded_at,
    null,
  );
  assert.equal((await recordedTimes(db, [mid.startTime])).size, 0);
  db.prepare("UPDATE settlement_periods SET first_recorded_at = '2026-12-28T17:40:00.000Z' WHERE start_time = ?")
    .bind(mid.startTime)
    .run();
  assert.equal((await recordedTimes(db, [mid.startTime])).size, 0);
  prices.push(quote);
  await scheduled(now + 5 * 60_000);
  const priced = await point();
  assert.equal(priced.price_gbp_mwh, 72.28);
  assert.equal(priced.recorded_at, "2026-12-28T17:50:00Z");
  assert.equal(priced.updated_at, "2026-12-28T17:50:00.000Z");
  assert.equal(
    db.prepare("SELECT first_recorded_at FROM settlement_periods WHERE start_time = ?").bind(mid.startTime).first()
      ?.first_recorded_at,
    "2026-12-28T17:50:00.000Z",
  );
  assert.equal((await recordedTimes(db, [mid.startTime])).get(mid.startTime), "2026-12-28T17:50:00Z");
});

await test("settlement upserts keep the first recorded time across replays and revisions", async (t) => {
  const quote = { ...mid };
  setup(t, { MID: [quote], outturn: [] });
  const db = database(t);
  const env = { ALERTS: db };
  const read = async () => (await (await range(db, "24h")).json()).points[0];
  await worker.scheduled({ scheduledTime: now }, env);
  assert.deepEqual(
    {
      first_recorded_at: db
        .prepare("SELECT first_recorded_at FROM settlement_periods WHERE start_time = ?")
        .bind(mid.startTime)
        .first()?.first_recorded_at,
      recorded_at: (await read()).recorded_at,
      updated_at: (await read()).updated_at,
    },
    {
      first_recorded_at: "2026-12-28T17:45:00.000Z",
      recorded_at: "2026-12-28T17:45:00Z",
      updated_at: "2026-12-28T17:45:00.000Z",
    },
  );
  await worker.scheduled({ scheduledTime: now + 5 * 60_000 }, env);
  assert.deepEqual(
    { recorded_at: (await read()).recorded_at, updated_at: (await read()).updated_at },
    { recorded_at: "2026-12-28T17:45:00Z", updated_at: "2026-12-28T17:45:00.000Z" },
  );
  quote.price = 80;
  await worker.scheduled({ scheduledTime: now + 10 * 60_000 }, env);
  const revised = await read();
  assert.equal(revised.price_gbp_mwh, 80);
  assert.equal(revised.recorded_at, "2026-12-28T17:45:00Z");
  assert.equal(revised.updated_at, "2026-12-28T17:55:00.000Z");
});

await test("a flat accepted instruction holds 47.5 MWh of wind below plan for 30 minutes", async (t) => {
  const longHold = { ...ramp, acceptanceTime: "2026-12-28T14:10:00Z", timeFrom: "2026-12-28T14:15:00Z" };
  const future = { ...ramp, acceptanceNumber: 11, timeFrom: "2026-12-28T17:50:00Z", timeTo: "2026-12-28T18:10:00Z" };
  setup(t, {
    BOALF: [longHold, longHold, future],
    all: register,
    physical: { data: [plan] },
  });
  const { turnDown, constraints } = await (await get("/api/snapshot")).json();
  assert.deepEqual(constraints, [
    { unit: longHold.bmUnit, number: longHold.acceptanceNumber, time: longHold.acceptanceTime },
  ]);
  assert.equal(turnDown.from, "2026-12-28T17:15:00Z");
  assert.equal(turnDown.to, "2026-12-28T17:45:00Z");
  assert.equal(turnDown.acceptances, 1);
  assert.equal(turnDown.mwh, 47.5);
  assert.equal(turnDown.windMwh, 47.5);
  assert.equal(turnDown.partial, false);
  assert.equal(turnDown.windPartial, false);
  assert.equal(turnDown.sampleAt, longHold.acceptanceTime);
  assert.equal(turnDown.benchmarkGbpMwh, 72.28);
  assert.equal(turnDown.benchmarkAt, mid.startTime);
  assert.equal(turnDown.gbp, 47.5 * 72.28);
  assert.equal(turnDown.windGbp, 47.5 * 72.28);
  assert.deepEqual(turnDown.units, [
    { unit: ramp.bmUnit, name: "Viking Energy wind farm unit 1", fuel: "WIND", averageMw: 95, mwh: 47.5 },
  ]);
  const page = await (await get("/")).text();
  assert.match(page, /Viking Energy<\/th>/);
  assert.doesNotMatch(page, /Viking Energy wind farm unit 1/);
  assert.match(page, /0\.1<small> GW<\/small><\/data> of wind held back/);
  assert.match(page, /95<small> MW/);
  assert.match(page, /£6,867\/hr<\/data>/);
  assert.doesNotMatch(page, /£3,433|£6,866\.60/);
  const csv = await (await get("/api/export.csv")).text();
  assert.match(csv, /curtailment_mwh,curtailment_gbp,benchmark_time_utc/);
  assert.match(
    csv,
    /BOALF\/PN,2026-12-28T17:15:00Z,,72.28,,Identified wind,,2026-12-28T17:45:00Z,47.5,3433.3,2026-12-28T17:00:00Z,false/,
  );
});

await test("later instructions supersede older segments, including a non-constraint instruction", () => {
  const later = {
    ...ramp,
    acceptanceTime: "2026-12-28T17:25:00Z",
    acceptanceNumber: 11,
    timeFrom: "2026-12-28T17:30:00Z",
    levelFrom: 67,
    levelTo: 67,
  };
  const from = Date.parse(ramp.timeFrom);
  const baseline = notifications([plan]);
  const units = new Map([[ramp.bmUnit, { name: "Viking Energy", fuel: "WIND" }]]);
  const estimate = heldEnergy(instructions([later, ramp], now), baseline, units, from, now);
  assert.equal(estimate.mwh, (95 + 40) / 4);
  assert.equal(estimate.acceptances, 2);

  const resumed = heldEnergy(instructions([ramp, { ...later, soFlag: false }], now), baseline, units, from, now);
  assert.equal(resumed.mwh, 95 / 4);
  assert.equal(resumed.acceptances, 1);
});

await test("integrates only the positive area when planned and accepted curves cross", () => {
  const ramping = { ...ramp, levelFrom: 87, levelTo: 127 };
  const from = Date.parse(ramp.timeFrom);
  const result = heldEnergy(instructions([ramping], now), notifications([plan]), new Map(), from, now);
  assert.equal(result.mwh, 2.5);
  assert.equal(result.windMwh, null);
});

await test("missing notifications yield partial coverage and signed MID is preserved", async (t) => {
  const quotes = [{ ...mid, price: -5 }];
  const other = { ...ramp, bmUnit: "T_GAS-1" };
  const physical = { data: [plan] };
  setup(t, {
    BOALF: [ramp, other],
    MID: quotes,
    all: [...register, { elexonBmUnit: other.bmUnit, fuelType: "CCGT" }],
    physical,
  });
  let { turnDown } = await (await get("/api/snapshot")).json();
  assert.equal(turnDown.partial, true);
  assert.equal(turnDown.windPartial, false);
  assert.equal(turnDown.mwh, 47.5);
  assert.equal(turnDown.windMwh, 47.5);
  assert.equal(turnDown.gbp, -237.5);
  quotes[0].price = 0;
  ({ turnDown } = await (await get("/api/snapshot")).json());
  assert.equal(turnDown.gbp, 0);
  quotes.length = 0;
  ({ turnDown } = await (await get("/api/snapshot")).json());
  assert.equal(turnDown.gbp, null);
  physical.data.length = 0;
  ({ turnDown } = await (await get("/api/snapshot")).json());
  assert.equal(turnDown.mwh, null);
  assert.equal(turnDown.windMwh, null);
  assert.equal(turnDown.windPartial, true);
});
