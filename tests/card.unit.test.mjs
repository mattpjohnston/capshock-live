import assert from "node:assert/strict";
import test from "node:test";
import { runnerImport } from "vite";

const { module } = await runnerImport("./src/view.ts", { configFile: false });
const { card } = module;

const plainText = (svg) =>
  svg
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

const bareHostOrUrl = /https?:\/\/|\b[a-z0-9-]+\.[a-z]{2,}\b/i;
const forbiddenCardText = /workers\.dev|matthewjohnston89|matt|johnston|capshock\.live/i;

function makeSnapshot(overrides = {}) {
  const start = "2026-12-28T17:00:00Z";
  const current = {
    start,
    period: 35,
    date: "2026-12-28",
    gbpMwh: 72.28,
    penceKwh: 7.228,
    volumeMwh: 10,
  };
  return {
    at: "2026-12-28T17:45:00Z",
    cap: 32.69,
    capEndsOn: "2027-03-31",
    capExpired: false,
    price: 7.228,
    current,
    deltaPercent: ((7.228 - 32.69) / 32.69) * 100,
    prices: [current],
    rollingPrices: [current],
    fuel: {
      time: "2026-12-28T17:40:00Z",
      total: 100,
      mix: [{ name: "Wind", mw: 40, percent: 40 }],
    },
    constraints: [],
    turnDown: {
      from: "2026-12-28T17:15:00Z",
      to: "2026-12-28T17:45:00Z",
      mwh: 800,
      windMwh: 800,
      partial: false,
      windPartial: false,
      acceptances: 2,
      sampleAt: "2026-12-28T17:45:00Z",
      units: [],
      gbp: null,
      windGbp: null,
      benchmarkGbpMwh: 72.28,
      benchmarkAt: start,
    },
    carbon: { time: start, to: "2026-12-28T17:30:00Z", actual: 81, index: "low" },
    regions: [],
    ...overrides,
  };
}

await test("share card shows CapShock Live and live headline without workers.dev host", () => {
  const svg = card(makeSnapshot());
  const text = plainText(svg);

  assert.match(svg, /^<svg\b[^>]*width="1200" height="675"/);
  assert.ok(text.includes("CapShock Live"));
  assert.ok(
    text.includes(
      "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is 7.23 p/kWh, 78% below the GB average Direct Debit rate of 32.69 p/kWh for Q1 2027.",
    ),
    text,
  );
  assert.ok(text.includes("Wholesale is not the household rate: the cap also covers networks and other costs."), text);
  assert.doesNotMatch(text, /raises the typical gas and electricity bill by 26%/);
  assert.doesNotMatch(svg, forbiddenCardText);
  assert.doesNotMatch(text, forbiddenCardText);
  assert.doesNotMatch(text, bareHostOrUrl);
  assert.match(svg, /fill="#43e6ac"[^>]*>78% below<\/tspan>/);
});

await test("share card renders above-cap, close-to-cap, negative, zero, expired and unavailable headlines without host text", () => {
  const cases = [
    {
      label: "above-cap delayed",
      overrides: {
        at: "2026-12-28T18:10:00Z",
        price: 123.45,
        current: {
          start: "2026-12-28T17:00:00Z",
          period: 35,
          date: "2026-12-28",
          gbpMwh: 1234.5,
          penceKwh: 123.45,
          volumeMwh: 10,
        },
        deltaPercent: ((123.45 - 32.69) / 32.69) * 100,
      },
      expectedHeadline:
        "The last recorded GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is 123.45 p/kWh, 278% above the GB average Direct Debit rate of 32.69 p/kWh for Q1 2027.",
      accent: /#ffc263[^>]*>278% above<\/tspan>/,
    },
    {
      label: "close to cap",
      overrides: { price: 32.69, deltaPercent: 0 },
      expectedHeadline:
        "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is 32.69 p/kWh, close to the GB average Direct Debit rate of 32.69 p/kWh for Q1 2027.",
      accent: null,
    },
    {
      label: "negative",
      overrides: { price: -5.2, deltaPercent: ((-5.2 - 32.69) / 32.69) * 100 },
      expectedHeadline:
        "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is negative, at -5.20 p/kWh.",
      accent: null,
    },
    {
      label: "zero",
      overrides: { price: 0, deltaPercent: -100 },
      expectedHeadline:
        "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is zero, at 0.00 p/kWh.",
      accent: null,
    },
    {
      label: "expired",
      overrides: { capExpired: true, deltaPercent: null },
      expectedHeadline: "The live GB wholesale electricity price is 7.23 p/kWh.",
      accent: null,
    },
    {
      label: "unavailable",
      overrides: {
        price: null,
        current: null,
        deltaPercent: null,
        rollingPrices: [],
        fuel: null,
        turnDown: null,
        carbon: null,
      },
      expectedHeadline: "The live GB wholesale electricity price is unavailable.",
      accent: null,
    },
  ];

  for (const { label, overrides, expectedHeadline, accent } of cases) {
    const svg = card(makeSnapshot(overrides));
    const text = plainText(svg);
    assert.ok(text.includes("CapShock Live"), label);
    assert.ok(text.includes(expectedHeadline), `${label}: ${text}`);
    assert.doesNotMatch(text, /101% below/i, label);
    assert.doesNotMatch(svg, /workers\.dev|matthewjohnston89/i, label);
    assert.doesNotMatch(text, /workers\.dev|matthewjohnston89|https?:\/\//i, label);
    if (accent) assert.match(svg, accent, label);
  }
});

await test("share card lifts the Ofgem cap label above the plotted range when prices peak above the cap", () => {
  const highPoints = [
    { start: "2026-12-28T16:00:00Z", period: 33, date: "2026-12-28", gbpMwh: 420, penceKwh: 42, volumeMwh: 10 },
    { start: "2026-12-28T17:00:00Z", period: 35, date: "2026-12-28", gbpMwh: 384, penceKwh: 38.4, volumeMwh: 10 },
  ];
  for (const layout of ["wide", "phone"]) {
    const svg = card(
      makeSnapshot({
        price: 38.4,
        current: highPoints[1],
        deltaPercent: ((38.4 - 32.69) / 32.69) * 100,
        prices: highPoints,
        rollingPrices: highPoints,
      }),
      layout,
    );
    const chartBox = /<svg aria-hidden="true" x="\d+" y="([\d.]+)" width="(\d+)" height="([\d.]+)"/.exec(svg);
    const capLabel =
      /<text x="(\d+)" y="([\d.]+)" text-anchor="end" font-size="\d+" fill="#ff7575">1 Jan 2027 Ofgem cap/.exec(svg);
    assert.ok(chartBox && capLabel, layout);
    const plotTop = Number(chartBox[1]) + (36 * Number(chartBox[3])) / 288;
    assert.ok(
      Number(capLabel[2]) <= plotTop - 10,
      `${layout}: cap label y=${capLabel[2]} should stay above plot top ${plotTop}`,
    );
    assert.match(svg, /<line x1="\d+" y1="[\d.]+" x2="\d+" y2="[\d.]+" stroke="#ff7575" stroke-dasharray="6 4"\/>/);
  }
});

await test("phone share card keeps product name, live headline, attributions and readable type scale without URLs", () => {
  const svg = card(makeSnapshot(), "phone");
  const text = plainText(svg);
  const dims = /^<svg\b[^>]*width="(\d+)" height="(\d+)"/.exec(svg);
  assert.ok(dims);
  const width = Number(dims[1]);
  assert.ok(width <= 600, `phone card width ${width} should avoid excessive downscaling`);
  assert.ok(text.includes("CapShock Live"));
  assert.ok(
    text.includes(
      "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is 7.23 p/kWh, 78% below the GB average Direct Debit rate of 32.69 p/kWh for Q1 2027.",
    ),
    text,
  );
  assert.ok(text.includes("Wholesale is not the household rate: the cap also covers networks and other costs."), text);
  for (const credit of [
    "Contains BMRS data © Elexon Limited copyright and database right 2026.",
    "Carbon Intensity data by NESO (CC BY 4.0).",
    "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
  ]) {
    assert.ok(text.includes(credit), credit);
  }
  assert.doesNotMatch(svg, forbiddenCardText);
  assert.doesNotMatch(text, forbiddenCardText);
  assert.doesNotMatch(text, bareHostOrUrl);
  const sizes = [...svg.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 0);
  // At 350px rendered width on a 390px phone, every text element must stay at least 10px high.
  assert.ok(
    (Math.min(...sizes) * 350) / width >= 10,
    `minimum scaled font size too small: ${Math.min(...sizes)}/${width}`,
  );
});
