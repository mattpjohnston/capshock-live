import assert from "node:assert/strict";
import test from "node:test";
import { get, setup } from "./feeds.mjs";

const cases = [
  ["NR1", 10, 10, 33.05, 51.76, 10.9, 29.28, 2158, 1713, 445, 1015, 855, 161, 26.61],
  ["NG1", 9, 11, 31.65, 51.38, 10.81, 29.37, 2113, 1672, 441, 979, 822, 157, 25.36],
  ["SW1A", 13, 12, 33.08, 42.88, 11.14, 30.19, 2152, 1706, 446, 983, 822, 162, 26.6],
  ["CH1", 6, 13, 34.44, 67.59, 10.9, 30.06, 2253, 1804, 449, 1108, 944, 164, 27.86],
  ["B1", 8, 14, 32.0, 57.16, 10.89, 29.68, 2152, 1708, 444, 1009, 849, 160, 25.6],
  ["NE1", 4, 15, 31.69, 61.51, 10.92, 29.77, 2162, 1723, 439, 1017, 861, 156, 25.46],
  ["M1", 3, 16, 32.85, 45.62, 10.85, 29.78, 2128, 1685, 443, 988, 829, 159, 26.49],
  ["AB10", 1, 17, 32.4, 55.07, 10.86, 29.84, 2152, 1717, 435, 1011, 860, 151, 26.35],
  ["EH1", 2, 18, 32.57, 61.33, 10.86, 29.86, 2179, 1734, 445, 1038, 877, 161, 26.11],
  ["BN1", 14, 19, 33.29, 52.25, 11.04, 29.21, 2178, 1734, 444, 1023, 863, 160, 26.88],
  ["SO14", 12, 20, 32.78, 47.74, 11.16, 29.1, 2160, 1719, 441, 994, 836, 157, 26.47],
  ["CF10", 7, 21, 32.92, 55.35, 11.08, 29.94, 2187, 1744, 443, 1025, 866, 159, 26.55],
  ["EX1", 11, 22, 32.86, 55.51, 11.11, 29.26, 2186, 1746, 440, 1024, 867, 157, 26.58],
  ["LS1", 5, 23, 32.11, 61.59, 10.89, 29.73, 2170, 1724, 446, 1028, 865, 162, 25.6],
];
const reading = (from) => ({ from, intensity: { forecast: 0 }, generationmix: [{ fuel: "wind", perc: 100 }] });
const nesoRegion = (regionid, from) => ({
  data: [{ regionid, shortname: "Region", dnoregion: "Network", data: [reading(from)] }],
});
const regional = (postcode) => get("/api/regional?postcode=" + encodeURIComponent(postcode));
const sample = "2026-12-28T17:00:00Z";

await test("ofgem rates match all 14 distribution regions with a fresh or absent NESO feed", async (t) => {
  const overrides = Object.fromEntries(cases.map(([postcode, nesoId]) => [postcode, nesoRegion(nesoId, sample)]));
  setup(t, overrides);
  for (const [postcode, , dnoId, ...values] of cases) {
    const [
      electricityUnitPence,
      electricityStandingPence,
      gasUnitPence,
      gasStandingPence,
      annualPounds,
      previousAnnualPounds,
      annualDeltaPounds,
      electricityAnnualPounds,
      previousElectricityAnnualPounds,
      electricityAnnualDeltaPounds,
      previousElectricityUnitPence,
    ] = values;
    const expected = {
      dnoId,
      electricityUnitPence,
      electricityStandingPence,
      gasUnitPence,
      gasStandingPence,
      annualPounds,
      previousAnnualPounds,
      annualDeltaPounds,
      electricityAnnualPounds,
      previousElectricityAnnualPounds,
      electricityAnnualDeltaPounds,
      previousElectricityUnitPence,
    };
    for (const estimated of [false, true]) {
      if (estimated) overrides[postcode].data = [];
      const response = await regional(postcode.toLowerCase());
      assert.equal(response.status, 200, postcode);
      const { cap, forecast, mix, time } = await response.json();
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, cap[key]])), expected, postcode);
      assert.equal(cap.estimated, estimated, postcode);
      assert.equal(cap.source, "Ofgem Q1 2027 (1 Jan–31 Mar 2027)");
      assert.equal(new URL(cap.sourceUrl).hostname, "www.ofgem.gov.uk");
      assert.ok(cap.previousSourceUrl.endsWith("/17a-PDF-Cap-Tables.pdf"));
      assert.equal(forecast, estimated ? null : 0);
      assert.equal(time, estimated ? null : sample);
      assert.deepEqual(mix, estimated ? [] : [{ fuel: "wind", percent: 100 }]);
      assert.equal(cap.locationAttributions.length, estimated ? 4 : 0);
    }
  }
});

await test("live NESO identity takes precedence over a district estimate even when grid data is stale", async (t) => {
  setup(t, { CH1: nesoRegion(8, "2026-12-28T00:00:00Z") });
  const { cap, forecast, mix, time } = await (await regional("CH1")).json();
  assert.equal(cap.dnoId, 14);
  assert.equal(cap.path, "/region/west-midlands");
  assert.equal(cap.estimated, false);
  assert.equal(forecast, null);
  assert.deepEqual(mix, []);
  assert.equal(time, null);
});

await test("an area-level match is marked as estimated and unrecognised areas stay unavailable", async (t) => {
  setup(t);
  const area = await (await regional("SW1")).json();
  assert.equal(area.cap.dnoId, 12);
  assert.equal(area.cap.estimated, true);
  assert.equal((await regional("BT1")).status, 404);
  assert.equal((await regional("ZZ9")).status, 503);
  assert.equal((await (await regional("EH1 1AA")).json()).cap.dnoId, 18);
  assert.equal((await regional("EH1 1A")).status, 400);
});
