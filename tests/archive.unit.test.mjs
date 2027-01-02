import assert from "node:assert/strict";
import test from "node:test";
import { home, market, origin, pageModified, retail, sitemap } from "../src/discovery.ts";

const recorded = "2026-12-28T17:45:02.001Z";
const snapshot = {
  at: "2026-12-28T17:46:00Z",
  current: { start: "2026-12-28T17:00:00Z", recordedAt: recorded },
  rollingPrices: [{ start: "2026-12-28T17:00:00Z", recordedAt: recorded }],
  regions: [],
  fuel: null,
  carbon: null,
  constraints: null,
  turnDown: null,
};
const archive = {
  points: [{ start_time: "2026-12-28T17:00:00Z", price_gbp_mwh: 72.28, recorded_at: recorded }],
};

await test("page dates and sitemap lastmod use the recorded price time, not the settlement start", () => {
  for (const page of [retail, market, home]) assert.equal(pageModified(page, snapshot, archive), recorded);
  const xml = sitemap(snapshot, archive);
  for (const path of ["/", retail.path, market.path])
    assert.ok(xml.includes(`<loc>${origin}${path}</loc><lastmod>${recorded}</lastmod>`), path);
  assert.doesNotMatch(xml, /<lastmod>2026-12-28T17:00:00Z<\/lastmod>/);
});

await test("an unarchived quote does not carry the snapshot clock", () => {
  const unarchived = {
    ...snapshot,
    current: { ...snapshot.current, recordedAt: null },
    rollingPrices: [{ ...snapshot.rollingPrices[0], recordedAt: null }],
  };
  assert.equal(pageModified(retail, unarchived), "2026-12-28T00:00:00Z");
  assert.equal(pageModified(market, unarchived), "2026-12-28T00:00:00Z");
});
