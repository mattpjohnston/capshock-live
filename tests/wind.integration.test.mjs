import assert from "node:assert/strict";
import test from "node:test";
import { get, setup } from "./feeds.mjs";

await test("the Worker joins mixed BOALF, PN and register IDs, separating unassigned wind from named farms", async (t) => {
  const timeFrom = "2026-12-28T17:15:00Z";
  const timeTo = "2026-12-28T17:45:00Z";
  const rows = [
    ["CLDNW-1", "T_CLDNW-1", 40],
    ["T_CLDCW-1", "CLDCW-1", 30],
    ["T_CLDSW-1", "CLDSW-1", 20],
    ["T_CLDNW-1", "CLDNW-1", 40],
    ["T_UNKNW-1", "T_UNKNW-1", 50],
    ["2__BLOND003", "2__BLOND003", 70],
    ["E_GFLDW-1", "GFLDW-1", 10],
    ["T_NEWFW-1", "T_NEWFW-1", 5],
  ];
  setup(t, {
    BOALF: rows.map(([bmUnit]) => ({
      bmUnit,
      timeFrom,
      timeTo,
      levelFrom: 0,
      levelTo: 0,
      soFlag: true,
      acceptanceNumber: 1,
      acceptanceTime: timeFrom,
    })),
    physical: {
      data: rows.map(([, nationalGridBmUnit, mw]) => ({
        nationalGridBmUnit,
        timeFrom,
        timeTo,
        levelFrom: mw,
        levelTo: mw,
      })),
    },
    all: [
      { nationalGridBmUnit: "CLDCW-1", bmUnitName: "CLDCW-1", fuelType: "WIND" },
      { elexonBmUnit: "T_UNKNW-1", bmUnitName: "UNKNW", fuelType: "WIND" },
      { nationalGridBmUnit: "GFLDW-1", bmUnitName: "GFLDW-1", fuelType: "WIND" },
      { elexonBmUnit: "T_NEWFW-1", bmUnitName: "New Farm", fuelType: "WIND" },
    ],
  });
  const { turnDown } = await (await get("/api/snapshot")).json();
  assert.equal(turnDown.acceptances, 7);
  assert.equal(turnDown.windMwh, 112.5);
  for (const path of ["/gb-wind-curtailment-live", "/"]) {
    const html = await (await get(path)).text();
    assert.match(html, /<th scope="col" class="place">\s*Location\s*<\/th>/);
    assert.match(html, /<th scope="row">Clyde<\/th><td class="place">Scotland<\/td><td><data>90<small> MW/);
    assert.match(html, /<th scope="row">Goole Fields<\/th><td class="place">England<\/td><td><data>10<small> MW/);
    assert.match(
      html,
      /<th scope="row">New Farm<\/th><td class="place">Location not listed<\/td><td><data>5<small> MW/,
    );
    assert.match(
      html,
      /Ranked by how much the grid operator asked each farm to cut output, averaged over the half hour\./,
    );
    assert.match(html, /Offshore farms: sea area or nearest coast not listed\./);
    assert.match(html, /120 MW of wind could not be assigned to a farm/);
    assert.doesNotMatch(html, /<th scope="row">(?:UNKNW|EDF|Clyde )/);
  }
});
