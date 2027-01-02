import assert from "node:assert/strict";
import test from "node:test";
import farms from "../src/wind-farms.json" with { type: "json" };
import { heldEnergy, instructions, notifications, rankWindFarms } from "../src/curtailment.ts";

const start = "2026-12-28T17:15:00Z";
const end = "2026-12-28T17:45:00Z";

function reduction(ids, plannedIds) {
  const profile = (bmUnit, level) => ({ bmUnit, timeFrom: start, timeTo: end, levelFrom: level, levelTo: level });
  const offers = ids.map((id) => ({
    ...profile(id, 0),
    acceptanceNumber: 1,
    acceptanceTime: start,
    soFlag: true,
  }));
  const plans = plannedIds.map((id) => profile(id, 20));
  return heldEnergy(
    instructions(offers, Date.parse(end)),
    notifications(plans),
    new Map(),
    Date.parse(start),
    Date.parse(end),
  );
}

await test("wind records have unique identifiers, human-readable names and a source", () => {
  const ids = new Set();
  for (const record of farms) {
    const { bmUnit, nationalGridBmUnit, name, group, aliases = [], source, kind, elexonFuelType } = record;
    assert.ok(kind === "farm" || kind === "supplier");
    assert.ok(elexonFuelType === "WIND" || elexonFuelType === null);
    assert.match(source, /\S/);
    assert.ok(Array.isArray(aliases));
    for (const id of [nationalGridBmUnit, ...(bmUnit === null ? [] : [bmUnit]), ...aliases]) {
      assert.match(id, /^[A-Z0-9_-]+$/);
      assert.ok(!ids.has(id), id);
      ids.add(id);
    }
    for (const label of [name, group]) {
      assert.match(label, /\p{Ll}/u);
      assert.doesNotMatch(label, /_|\b[A-Z]{4,}\b|\b[A-Z]+-?\d+/);
    }
  }
});

await test("both registers, grid-only records and short aliases resolve to the same named unit", () => {
  const ids = farms.flatMap(({ bmUnit, nationalGridBmUnit, aliases = [] }) =>
    [bmUnit, nationalGridBmUnit, ...aliases].filter(Boolean),
  );
  const result = reduction(ids, ids.toReversed());
  assert.equal(result.units.length, 290);
  const december = farms.filter((farm) => farm.capShockCurtailmentDec2026);
  assert.equal(december.length, 119);
  const byId = new Map(result.units.map((unit) => [unit.unit, unit]));
  for (const farm of farms) {
    const id = farm.bmUnit ?? farm.nationalGridBmUnit;
    const unit = byId.get(id);
    assert.equal(unit?.name, farm.name, id);
    assert.equal(unit.group, farm.group, id);
    assert.equal(unit.fuel, farm.elexonFuelType, id);
    assert.equal(unit.averageMw, 20, id);
  }
  assert.equal(new Set(december.map((farm) => byId.get(farm.bmUnit).group)).size, 78);
});

await test("omitted farm names and aliases resolve even when plans use a different identifier", () => {
  const result = reduction(
    ["T_CUMHW-2", "T_WHILW-1", "KILBW", "MILWW", "PNYCW-1", "C__PSTAT011"],
    ["CUMHW-2", "WHILW-1", "T_KILBW-1", "MILWW-1", "T_PNYCW-1", "TMNCW-1"],
  );
  assert.equal(result.windMwh, 60);
  assert.equal(result.windPartial, false);
  assert.deepEqual(result.units.map(({ name, group }) => [name, group]).toSorted(), [
    ["Cumberhead West", "Cumberhead West"],
    ["Kilbraur", "Kilbraur"],
    ["Millennium Wind", "Millennium"],
    ["Pen y Cymoedd", "Pen y Cymoedd"],
    ["Tom nan Clach", "Tom nan Clach"],
    ["Whitelee", "Whitelee"],
  ]);
});

await test("Clyde North, Central and South count once each without absorbing Clashindarroch", () => {
  const result = reduction(
    ["T_CLDNW-1", "T_CLDCW-1", "T_CLDSW-1", "CLDNW-1", "E_CLDRW-1"],
    ["CLDNW-1", "CLDCW-1", "CLDSW-1", "CLDRW-1"],
  );
  assert.deepEqual(rankWindFarms(result.units).largest, [
    { name: "Clyde", region: "Scotland", mw: 60 },
    { name: "Clashindarroch", region: "Scotland", mw: 20 },
  ]);
});
