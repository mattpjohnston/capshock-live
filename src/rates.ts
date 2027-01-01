import { lookup } from "./data.ts";
// Modal DNO of Code-Point Open postcode units within each district or area,
// using the October 2026 OS release and the May 2024 NESO licence-area polygons.
// https://www.ordnancesurvey.co.uk/products/code-point-open
// https://www.neso.energy/data-portal/gis-boundaries-gb-dno-license-areas
import districts from "./dno-districts.json" with { type: "json" };

const source = "Ofgem Q1 2027 (1 Jan–31 Mar 2027)";
const sourceUrl =
  "https://www.ofgem.gov.uk/sites/default/files/2026-11/energy-price-cap-levels-1-January-to-31-March-2027.pdf";
const previousSourceUrl = "https://www.ofgem.gov.uk/sites/default/files/2026-08/17a-PDF-Cap-Tables.pdf";

export const networkCredit = "Supported by National Energy SO Open Data";
export const locationAttributions = [
  "Contains Ordnance Survey data © Crown copyright and database right 2026.",
  "Contains Royal Mail data © Royal Mail copyright and database right 2026.",
  "Contains National Statistics data © Crown copyright and database right 2026.",
  networkCredit,
];

// Ofgem periods 17b and 17a. Values are pre-VAT annual benchmarks in integer
// pennies, with the nil-consumption value providing the standing charge.
type Region = readonly [
  nesoId: number,
  name: string,
  operator: string,
  electricityNil: number,
  electricityTypical: number,
  gasNil: number,
  gasTypical: number,
  previousElectricityNil: number,
  previousElectricityTypical: number,
  previousGasTypical: number,
];
const regions = {
  10: [10, "Eastern England", "UK Power Networks", 18891, 101521, 10179, 108824, 18920, 85453, 81779],
  11: [9, "East Midlands", "National Grid Electricity Distribution", 18754, 97887, 10208, 108057, 18780, 82168, 81009],
  12: [13, "London", "UK Power Networks", 15651, 98347, 10493, 111260, 15664, 82153, 84202],
  13: [6, "Merseyside and North Wales", "SP Energy Networks", 24672, 110764, 10448, 109038, 24695, 94350, 81981],
  14: [8, "West Midlands", "National Grid Electricity Distribution", 20863, 100852, 10316, 108873, 20889, 84897, 81819],
  15: [4, "North East England", "Northern Powergrid", 22452, 101672, 10349, 109115, 22478, 86116, 82059],
  16: [3, "North West England", "Electricity North West", 16653, 98775, 10352, 108555, 16672, 82895, 81502],
  17: [
    1,
    "North Scotland",
    "Scottish and Southern Electricity Networks",
    20101,
    101096,
    10374,
    108655,
    20125,
    85991,
    81602,
  ],
  18: [2, "South Scotland", "SP Energy Networks", 22387, 103802, 10379, 108661, 22414, 87679, 81607],
  19: [14, "South East England", "UK Power Networks", 19070, 102291, 10153, 110017, 19096, 86295, 82971],
  20: [
    12,
    "Southern England",
    "Scottish and Southern Electricity Networks",
    17424,
    99366,
    10116,
    111076,
    17451,
    83617,
    84033,
  ],
  21: [7, "South Wales", "National Grid Electricity Distribution", 20201, 102496, 10406, 110624, 20224, 86609, 83569],
  22: [
    11,
    "South West England",
    "National Grid Electricity Distribution",
    20261,
    102406,
    10173,
    110673,
    20287,
    86742,
    83627,
  ],
  23: [5, "Yorkshire", "Northern Powergrid", 22479, 102750, 10336, 108835, 22509, 86516, 81783],
} satisfies Record<number, Region>;

type DnoId = keyof typeof regions;
function isDnoId(id: number): id is DnoId {
  return Object.hasOwn(regions, id);
}
const dnoIds = new Map<number, DnoId>();
const outward = new Map<string, DnoId>();
const areas = new Set<string>();
for (const key of Object.keys(regions)) {
  const id = Number(key);
  if (!isDnoId(id)) continue;
  dnoIds.set(regions[id][0], id);
  const codes = districts[id];
  for (const postcode of codes.districts.split(" ")) {
    outward.set(postcode, id);
    // SW1 and other subdivided districts share the network of their lettered districts.
    if (/\d[A-Z]$/.test(postcode)) outward.set(postcode.slice(0, -1), id);
  }
  for (const area of codes.areas.split(" ")) areas.add(area);
}

const penny = (rate: number) => Math.round(rate * 100) / 100;
const annual = (electricity: number, gas: number) => Math.round((100 * electricity + 105 * gas) / 10_000);
function capRates(id: DnoId) {
  const [, name, , electricityNil, electricity, gasNil, gas, previousElectricityNil, previousElectricity, previousGas] =
    regions[id];
  const annualPounds = annual(electricity, gas);
  const previousAnnualPounds = annual(previousElectricity, previousGas);
  return {
    dnoId: id,
    path: "/region/" + name.toLowerCase().replaceAll(" ", "-"),
    electricityUnitPence: penny((electricity - electricityNil) / 2500),
    previousElectricityUnitPence: penny((previousElectricity - previousElectricityNil) / 2500),
    electricityStandingPence: penny(electricityNil / 365),
    gasUnitPence: penny(((gas - gasNil) * 105) / 950_000),
    gasStandingPence: penny((gasNil * 105) / 36_500),
    annualPounds,
    previousAnnualPounds,
    annualDeltaPounds: annualPounds - previousAnnualPounds,
    electricityAnnualPounds: Math.round(electricity / 100),
    previousElectricityAnnualPounds: Math.round(previousElectricity / 100),
    electricityAnnualDeltaPounds: Math.round((electricity - previousElectricity) / 100),
    source,
    sourceUrl,
    previousSourceUrl,
  };
}

export const regionalCaps = Array.from(dnoIds.values(), (id) => {
  const [nesoId, name, operator] = regions[id];
  return { ...capRates(id), nesoId, name, operator };
});
export type RegionalCap = (typeof regionalCaps)[number];
function spread(key: "electricityUnitPence" | "electricityStandingPence") {
  const values = regionalCaps.map((region) => region[key]);
  return Math.min(...values).toFixed(2) + "p–" + Math.max(...values).toFixed(2) + "p";
}
export const january = {
  unit: spread("electricityUnitPence"),
  standing: spread("electricityStandingPence"),
  previousSourceUrl,
  sourceUrl,
};

export async function regional(code: string) {
  if (!areas.has(code.match(/^[A-Z]+/)?.[0] ?? "")) return "unrecognised";
  const district = outward.get(code);
  const live = await lookup(code);
  const id = district ?? (live?.regionid ? dnoIds.get(live.regionid) : undefined);
  if (id === undefined) return live?.regionid === null ? "unrecognised" : null;
  const [regionid, name, dno] = regions[id];
  // A district can straddle networks. Never attach a neighbouring region's forecast to its rates.
  const reading = live?.regionid === regionid ? live : null;
  return {
    name,
    dno,
    regionid,
    forecast: reading?.forecast ?? null,
    mix: reading?.mix ?? [],
    time: reading?.time ?? null,
    cap: { ...capRates(id), estimated: !reading, locationAttributions: district ? locationAttributions : [] },
  };
}
