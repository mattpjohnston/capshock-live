import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { chromium } from "playwright";
import { market, wind } from "../src/discovery.ts";
import { logo } from "../src/icons.ts";
import { regionalCaps } from "../src/rates.ts";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  const fonts = await Promise.all(
    ["paper", "sans"].map(async (name) => {
      const bytes = await readFile("public/fonts/" + name + ".woff2");
      return `@font-face{font-family:${name};src:url(data:font/woff2;base64,${bytes.toString("base64")});font-weight:100 800}`;
    }),
  );
  const render = async (path, topic, body, note) => {
    await page.setContent(`<!doctype html><style>
      ${fonts.join("")}
      body {margin:0; box-sizing:border-box; height:630px; padding:48px 64px; display:grid; grid-template-rows:88px 1fr 90px;
        color:#f5f6f7; background:#090c11; font:32px sans}
      header,footer,.pair {display:flex; justify-content:space-between; align-items:center}
      header {padding-bottom:28px; border-bottom:1px solid #58616a}
      header b {display:flex; align-items:center; gap:12px; font-size:40px}
      header span,footer,small {color:#b2b7ba}
      main {display:grid; align-content:center; gap:28px}
      h1 {font:600 68px/1.1 sans; margin:0}
      data {font:500 98px/1.2 paper; font-feature-settings:"zero" 0, "calt" 0, "liga" 0}
      small {font:400 40px paper}
      footer {font-size:30px; border-top:1px solid #58616a; padding-top:18px}
      section {display:grid; gap:6px}
      section + section {text-align:right}
      .bill {font-size:128px}
    </style>
    <header><b><svg width="40" height="43" viewBox="0 0 32 34">${logo}</svg>CapShock Live</b><span>${topic}</span></header>
    <main>${body}</main><footer>${note}</footer>`);
    await page.evaluate(() => document.fonts.ready);
    const file = path ? "public/og" + path + ".png" : "src/og.png";
    await mkdir(dirname(file), { recursive: true });
    await page.screenshot({ path: file });
  };

  const quarter = "Ofgem price cap, Jan–Mar 2027";
  await render(
    "",
    quarter,
    `Typical gas and electricity bill, GB average
    <div class="pair"><data class="bill">£2,166<small>/yr</small></data><data>+26%</data></div>`,
    "Up £443 a year from £1,723 in October to December 2026.",
  );
  for (const region of regionalCaps) {
    await render(
      region.path,
      quarter,
      `<h1>${region.name}</h1><div class="pair">
      <section>Direct Debit electricity<data>${region.electricityUnitPence.toFixed(2)}<small> p/kWh</small></data></section>
      <section>Standing charge<data>${region.electricityStandingPence.toFixed(2)}<small> p/day</small></data></section></div>`,
      `Typical gas and electricity bill £${region.annualPounds.toLocaleString("en-GB")} a year, up £${region.annualDeltaPounds} since Oct–Dec 2026.`,
    );
  }
  await render(
    market.path,
    "Great Britain",
    "<h1>Wholesale electricity prices</h1>Half-hourly prices, fuel mix and carbon intensity",
    "Elexon BMRS and NESO Carbon Intensity",
  );
  await render(
    wind.path,
    "Great Britain",
    "<h1>Wind curtailment</h1>Estimated wind power held back in the last 30 minutes",
    "Elexon BMRS dispatch instructions and generation plans",
  );
} finally {
  await browser.close();
}
