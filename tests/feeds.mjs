import { runnerImport } from "vite";
// Node's type stripping does not compile JSX. Use the same TSX transform as the Worker build.
const { module } = await runnerImport("./src/index.ts", { configFile: false });
export const worker = module.default;
const now = Date.parse("2026-12-28T17:45:00Z");
const startTime = "2026-12-28T17:00:00Z";
export const mid = { dataProvider: "APXMIDP", startTime, price: 72.28, volume: 10, settlementPeriod: 35 };
const action = {
  soFlag: true,
  bmUnit: "T_FOYE-1",
  acceptanceTime: "2026-12-28T17:31:00Z",
  acceptanceNumber: 123,
  timeFrom: "2026-12-28T17:34:00Z",
  timeTo: "2026-12-28T18:00:00Z",
  levelFrom: 12,
  levelTo: 12,
};
const regional = { shortname: "South Scotland", regionid: 2, dnoregion: "SP Distribution" };
const reading = { from: startTime, intensity: { forecast: 0 }, generationmix: [{ fuel: "wind", perc: 100 }] };
const feeds = {
  MID: [mid, { ...mid, price: 0, volume: 0, dataProvider: "N2EXMIDP" }],
  FUELINST: Object.entries({ WIND: 40, CCGT: 30, NUCLEAR: 20, INTFR: 10, INTIRL: -5 }).map(
    ([fuelType, generation]) => ({ fuelType, generation, publishTime: "2026-12-28T17:40:00Z" }),
  ),
  BOALF: [action, action, { ...action, soFlag: false, acceptanceNumber: 124 }],
  physical: {
    data: [
      { bmUnit: action.bmUnit, timeFrom: "2026-12-28T17:30:00Z", timeTo: action.timeTo, levelFrom: 107, levelTo: 107 },
    ],
  },
  all: [{ elexonBmUnit: action.bmUnit, bmUnitName: "Foel wind farm unit 1", fuelType: "WIND" }],
  intensity: { data: [{ from: startTime, to: "2026-12-28T17:30Z", intensity: { actual: 81, index: "low" } }] },
  regional: { data: [{ from: startTime, regions: [{ ...regional, ...reading }] }] },
  EH1: { data: [{ ...regional, data: [reading] }] },
};
export function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["Date"], now });
  const data = { ...feeds, ...overrides };
  t.mock.method(globalThis, "fetch", async (input) => {
    const path = new URL(input).pathname;
    if (path.endsWith("/acceptances/all")) return Response.json({ data: data.BOALF });
    const key = path.endsWith("/physical/all")
      ? "physical"
      : path
          .replace(/\/stream$/, "")
          .split("/")
          .pop();
    return key in data ? Response.json(data[key]) : new Response(null, { status: 503 });
  });
}
export function get(path, env = {}, init) {
  return worker.fetch(new Request("https://capshock.live" + path, init), env);
}
