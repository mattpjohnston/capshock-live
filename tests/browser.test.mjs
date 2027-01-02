import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { database } from "./database.mjs";
import { setup, get, mid, worker } from "./feeds.mjs";

const publicOrigin = "https://capshock-live.matthewjohnston89.workers.dev";

async function checkAccessibility(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    [],
  );
}
async function dashboard(t, env = {}, feeds = {}, javaScriptEnabled = true, { hasTouch = true } = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    javaScriptEnabled,
    permissions: ["clipboard-read", "clipboard-write"],
    hasTouch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  setup(t, feeds);
  let offline = false;
  await page.route(
    (url) => ["https://capshock.live", publicOrigin].includes(url.origin),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (offline) return route.abort();
      if (/^\/(?:app.js|plot.js|style.css|favicon.ico|fonts\/\w+.woff2)$/.test(url.pathname)) {
        return route.fulfill({ path: "public" + url.pathname });
      }
      const response = await get(url.pathname + url.search, env, {
        method: req.method(),
        headers: await req.allHeaders(),
        body: req.postData(),
      });
      return route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    },
  );
  return {
    page,
    errors,
    network: (available) => {
      offline = !available;
    },
  };
}
function windyHalfHour(
  wind = [
    ["T_MOWEO-1", "Moray East OWF1", 700],
    ["T_MOWWO-1", "Moray West OWF1", 660],
    ["T_VKNGW-1", "Viking Energy Windfarm BMU-1", 120],
    ["T_VKNGW-2", "Viking Energy Windfarm BMU-2", 115],
    ["T_TKNEW-1", "Triton Knoll OSP East 1", 60],
    ["T_TKNWW-1", "Triton Knoll OSP west 1", 60],
    ["T_HAGHW-2", "Hagshaw Repower 2", 80],
    ...[170, 169, 168, 167, 166, 165].map((mw, i) => ["T_SGRWO-" + (i + 1), "Seagreen1 Offshore WF " + (i + 1), mw]),
  ],
) {
  const timeFrom = "2026-12-28T17:15:00Z";
  const timeTo = "2026-12-28T17:45:00Z";
  return {
    MID: [{ ...mid, startTime: "2026-12-28T16:30:00Z", price: -2.5 }, mid],
    FUELINST: Object.entries({ WIND: 11200, CCGT: 8000, NUCLEAR: 4200, INTFR: 1300 }).map(([fuelType, generation]) => ({
      fuelType,
      generation,
      publishTime: timeTo,
    })),
    all: wind.map(([elexonBmUnit, bmUnitName]) => ({ elexonBmUnit, bmUnitName, fuelType: "WIND" })),
    BOALF: wind.map(([bmUnit]) => ({
      bmUnit,
      timeFrom,
      timeTo,
      soFlag: true,
      acceptanceNumber: 1,
      acceptanceTime: timeFrom,
      levelFrom: 0,
      levelTo: 0,
    })),
    physical: { data: wind.map(([bmUnit, , mw]) => ({ bmUnit, timeFrom, timeTo, levelFrom: mw, levelTo: mw })) },
  };
}

await test("negative and zero prices keep settlement time and date without over-100% wording", async (t) => {
  const quote = { ...mid };
  const { page } = await dashboard(t, {}, { MID: [quote] });
  for (const [price, expected] of [
    [-52, "negative, at -5.20"],
    [-0.04, "negative, at -0.004"],
    [0, "zero, at 0.00"],
  ]) {
    quote.price = price;
    await page.goto("https://capshock.live/");
    const headline = await page.getByRole("heading", { level: 1 }).innerText();
    assert.equal(
      headline,
      "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is " + expected + " p/kWh.",
    );
    assert.doesNotMatch(headline, /101% below/i);
    assert.doesNotMatch(headline, /% below/i);
    const reading = expected.replace(/^(?:negative|zero), at /, "");
    assert.equal(await page.locator(".quote data").textContent(), reading + "p/kWh");
    if (price < 0) assert.ok((await page.getByRole("main").innerText()).includes("low of " + reading + " p/kWh"));
    const chart = page.getByRole("group", { name: /Inspect recorded/ });
    await chart.focus();
    assert.ok((await chart.locator("output").innerText()).includes(reading + " p/kWh"));
    await page.getByRole("button", { name: "Price table" }).click();
    assert.equal(await page.getByRole("cell", { name: reading, exact: true }).count(), price === 0 ? 2 : 1);
    await page.goto("https://capshock.live/uk-wholesale-electricity-price-today");
    const guide = await page.getByRole("main").innerText();
    assert.ok(guide.includes((price < 0 ? "-" : "") + "£" + Math.abs(price).toFixed(2) + "/MWh"));
    assert.ok(guide.includes(reading + " p/kWh"));
  }
});

await test("the current settlement completes a lagging archive on the first chart and in both UK tables", async (t) => {
  const db = database(t);
  db.prepare(`INSERT INTO settlement_periods(start_time,settlement_date,settlement_period,price_gbp_mwh,source,updated_at)
    VALUES ('2026-12-28T16:30:00Z','2026-12-28',34,50,'MID',CURRENT_TIMESTAMP)`).run();
  const { page } = await dashboard(
    t,
    { ALERTS: db },
    { MID: [{ ...mid, startTime: "2026-12-28T16:30:00Z", price: 10 }, mid] },
  );
  await page.goto("https://capshock.live/");
  const plot = page.getByRole("group", { name: /Inspect recorded/ });
  await plot.focus();
  assert.match(await plot.locator("output").innerText(), /28 Dec 17:00 UTC/);
  assert.equal(await plot.locator(".sample").count(), 2);
  await page.getByRole("button", { name: "Price table" }).click();
  for (const path of ["/", "/uk-wholesale-electricity-price-today"]) {
    if (path !== "/") await page.goto("https://capshock.live" + path);
    const table = page.getByRole("table").first();
    assert.deepEqual(await table.locator("tbody time").allTextContents(), ["28 Dec 17:00", "28 Dec 16:30"]);
    assert.equal(await table.getByRole("cell", { name: "7.23", exact: true }).count(), 1);
    assert.equal(await table.getByRole("cell", { name: "1.00", exact: true }).count(), 1);
  }
});

await test("the farm table sums Clyde across both ID systems and names previously omitted farms", async (t) => {
  const feeds = windyHalfHour([
    ["T_CLDNW-1", "CLDNW", 100],
    ["CLDCW-1", "CLDCW", 90],
    ["T_CLDSW-1", "CLDSW", 80],
    ["T_CUMHW-2", "T_CUMHW-2", 220],
    ["WHILW-1", "WHILW-1", 200],
    ["KILBW", "KILBW", 150],
    ["MILWW", "MILWW", 140],
  ]);
  const { page } = await dashboard(t, {}, feeds);
  await page.goto("https://capshock.live/");
  const table = page.getByRole("table", { name: /Largest wind farm/ });
  assert.deepEqual(await table.getByRole("rowheader").allTextContents(), [
    "Clyde",
    "Cumberhead West",
    "Whitelee",
    "Kilbraur",
    "Millennium",
  ]);
  assert.deepEqual(await table.getByRole("row", { name: /Clyde/ }).getByRole("cell").allTextContents(), [
    "Scotland",
    "270 MW",
  ]);
});

const london = {
  data: [
    {
      regionid: 13,
      shortname: "London",
      dnoregion: "UKPN London",
      data: [
        {
          from: mid.startTime,
          intensity: { forecast: 38 },
          generationmix: Object.entries({
            gas: 35,
            wind: 23,
            imports: 17,
            biomass: 9,
            solar: 6,
            other: 5,
            nuclear: 3,
            hydro: 2,
          }).map(([fuel, perc]) => ({ fuel, perc })),
        },
      ],
    },
  ],
};

await test("a full postcode waits for submit, keeps the chart balanced and announces just the result", async (t) => {
  const { page } = await dashboard(t, {}, { ...windyHalfHour(), SW1A: london });
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 800 });
  const lookups = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/regional")) lookups.push(req.url());
  });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  const input = page.getByLabel(/Enter your GB postcode/);
  const grid = page.getByRole("heading", { name: "Grid bottlenecks" });
  const top = (await grid.boundingBox()).y;
  for (const value of ["SW1", "SW1A", "SW1A 1", "SW1A 1AA"]) {
    await input.fill(value);
    await page.clock.fastForward(900);
    assert.equal((await grid.boundingBox()).y, top);
  }
  assert.deepEqual(lookups, []);
  await input.press("Enter");
  await page.getByText("Grid forecast", { exact: false }).waitFor();
  assert.deepEqual(lookups, ["https://capshock.live/api/regional?postcode=SW1A"]);
  assert.equal(await page.getByRole("status").filter({ hasText: "London" }).innerText(), "London, 33.08 p/kWh.");
  assert.ok(await page.getByText(/district can cross network boundaries/).isVisible());
  assert.ok(await page.getByText("UK Power Networks", { exact: true }).isVisible());
  const foot = await page.getByRole("contentinfo").boundingBox();
  const farms = await page.getByRole("table", { name: /Largest wind farm/ }).boundingBox();
  assert.ok(foot.y - farms.y - farms.height < 120, "No empty left column after lookup");
  const bill = await page.getByText(/Typical gas and electricity bill.*Oct–Dec/).boundingBox();
  const next = await grid.boundingBox();
  assert.ok(next.x <= bill.x + 1 && next.y - bill.y - bill.height < 200, "Grid readings follow the bill");
  await checkAccessibility(page);
});

await test("reload, range links, Back and Forward restore the district and the table without sharing a full postcode", async (t) => {
  const { page, errors } = await dashboard(t);
  await page.goto("https://capshock.live/");
  const input = page.getByLabel(/Enter your GB postcode/);
  await input.fill("SW1A 1AA");
  await input.press("Enter");
  const link = page.getByRole("link", { name: "See the London price cap" });
  await link.waitFor();
  assert.equal(page.url(), "https://capshock.live/?postcode=SW1A");
  await link.click();
  await page.goBack();
  await link.waitFor();
  await page.getByRole("button", { name: "Price table" }).click();
  await page.getByRole("link", { name: "7d", exact: true }).click();
  await link.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("postcode"), "SW1A");
  await page.reload();
  await link.waitFor();
  assert.equal(await input.inputValue(), "SW1A");
  assert.ok(await page.getByRole("table", { name: /wholesale settlements/ }).isVisible());
  await input.fill("EH1");
  await input.press("Enter");
  const edinburgh = page.getByRole("heading", { name: "EH1 South Scotland" });
  await edinburgh.waitFor();
  await page.goBack();
  await link.waitFor();
  assert.equal(await input.inputValue(), "SW1A");
  await page.goForward();
  await edinburgh.waitFor();
  assert.equal(await input.inputValue(), "EH1");
  assert.deepEqual(errors, []);
});

await test("out-of-area and unknown postcodes are invalid, a service outage is retryable", async (t) => {
  const { page } = await dashboard(t);
  await page.goto("https://capshock.live/");
  const input = page.getByLabel(/Enter your GB postcode/);
  for (const [code, place] of [
    ["IM1 1AA", "Isle of Man"],
    ["JE2 3AA", "Jersey"],
    ["GY1 1AA", "Guernsey"],
    ["BT1 1AA", "Northern Ireland"],
    ["ZZ99 9ZZ", null],
    ["SW99", null],
  ]) {
    await input.fill(code);
    const response = page.waitForResponse("**/api/regional?postcode=*");
    await input.press("Enter");
    const retry = code === "SW99";
    assert.equal((await response).status(), retry ? 503 : 404);
    const status = page.getByRole("status").filter({
      hasText: retry ? /unavailable.*later/i : place ? /England, Scotland and Wales only/ : /postcode not recognised/i,
    });
    await status.waitFor();
    if (place) assert.ok((await status.innerText()).includes(place));
    assert.equal(await input.getAttribute("aria-invalid"), retry ? null : "true");
    if (!retry) assert.ok(await page.getByText(/across 14 regions/).isHidden());
  }
  await input.fill("EH1");
  await input.press("Enter");
  const operator = page.getByText("SP Energy Networks", { exact: true });
  await operator.waitFor();
  assert.equal(await input.getAttribute("aria-invalid"), null);
  await input.fill("12345");
  await input.press("Enter");
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.ok(await operator.isHidden());
});

await test("unknown pages have an HTML route home and unknown ranges default to 24h", async (t) => {
  const { page } = await dashboard(t);
  const missing = await page.goto("https://capshock.live/about");
  assert.equal(missing.status(), 404);
  assert.match(missing.headers()["content-type"], /text\/html/);
  assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Page not found");
  assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex");
  assert.equal(await page.locator('link[rel="canonical"]').count(), 0);
  assert.equal(await page.locator("footer [aria-current]").count(), 0);
  await page
    .getByRole("main")
    .getByRole("link", { name: /live dashboard/i })
    .click();
  assert.equal(page.url(), "https://capshock.live/");
  await page.goto("https://capshock.live/?range=7D");
  assert.equal(await page.locator(".range [aria-current]").innerText(), "24h");
  const api = await get("/api/missing");
  assert.equal(api.status, 404);
  assert.equal((await api.json()).error, "Not found.");
});

await test("headline separates wholesale from the household cap rate for positive, zero and negative prices", async (t) => {
  const quote = { ...mid };
  const { page } = await dashboard(t, {}, { MID: [quote] });
  quote.price = 72.28;
  await page.goto("https://capshock.live/");
  const positive = await page.getByRole("heading", { level: 1 }).innerText();
  assert.match(positive, /live GB wholesale electricity price/i);
  assert.match(
    positive,
    /17:00–17:30 UTC on 28 Dec 2026 is 7\.23 p\/kWh, 78% below the GB average Direct Debit rate of 32\.69 p\/kWh for Q1 2027\./,
  );
  assert.ok(positive.includes("Wholesale is not the household rate: the cap also covers networks and other costs."));
  assert.doesNotMatch(positive, /raises the typical gas and electricity bill by 26%/);
  for (const [price, state] of [
    [0, "zero, at 0.00"],
    [-52, "negative, at -5.20"],
  ]) {
    quote.price = price;
    await page.goto("https://capshock.live/");
    const headline = await page.getByRole("heading", { level: 1 }).innerText();
    assert.equal(
      headline,
      "The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is " + state + " p/kWh.",
    );
    assert.doesNotMatch(headline, /% below/i);
  }
});

await test("the first screen explains wholesale against the cap, with one retail rate and waitlist", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.goto("https://capshock.live/");
  const title = await page.getByRole("heading", { level: 1 }).innerText();
  assert.match(title, /live GB wholesale electricity price/i);
  assert.match(
    title,
    /17:00–17:30 UTC on 28 Dec 2026 is 7\.23 p\/kWh, 78% below the GB average Direct Debit rate of 32\.69 p\/kWh for Q1 2027\./,
  );
  assert.match(title, /Wholesale is not the household rate: the cap also covers networks and other costs\./);
  assert.doesNotMatch(title, /raises the typical gas and electricity bill by 26%/);
  const text = await page.getByRole("main").innerText();
  assert.match(text, /Wholesale only/);
  assert.equal(text.match(/32\.69\s*p\/kWh/g)?.length, 1);
  assert.equal(await page.getByRole("button", { name: "Negative price alert waitlist", exact: true }).count(), 1);
});

await test("wind power and wholesale value fit beside the chart and precede the fuel mix on phones", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  const chart = await page.getByRole("img", { name: /half-hourly wholesale/ }).boundingBox();
  const wind = page.getByText(/GW of wind held back/);
  const box = await wind.boundingBox();
  assert.ok(box.x >= chart.x + chart.width && box.y + box.height <= 800, "Wind headline beside chart");
  assert.match(await wind.innerText(), /2\.8 GW of wind held back/);
  const value = await page.getByText(/£202,000\/hr/).boundingBox();
  assert.ok(value.y + value.height <= 800);
  assert.ok(await page.getByText(/about 20% of available wind/i).isVisible());
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await wind.boundingBox();
  const mix = await page.getByRole("heading", { name: "GB fuel mix" }).boundingBox();
  assert.ok(mobile.y + mobile.height < mix.y);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

await test("wind farm rankings include every unit before selecting the largest reductions", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.goto("https://capshock.live/");
  const farms = page.getByRole("table", { name: "Largest wind farm reductions" });
  assert.ok(await farms.isVisible());
  assert.deepEqual(await farms.getByRole("rowheader").allTextContents(), [
    "Seagreen",
    "Moray East",
    "Moray West",
    "Viking",
    "Triton Knoll",
  ]);
  assert.deepEqual(
    await farms
      .locator("tbody tr")
      .evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent.trim()))),
    [
      ["Seagreen", "Offshore", "1,005 MW"],
      ["Moray East", "Offshore", "700 MW"],
      ["Moray West", "Offshore", "660 MW"],
      ["Viking", "Scotland", "235 MW"],
      ["Triton Knoll", "Offshore", "120 MW"],
    ],
  );
});

await test("visitor copy fixes: farm locations and reason, mobile postcode result in view, and waitlist names its alerts", async (t) => {
  const { page, errors } = await dashboard(t, {}, { ...windyHalfHour(), SW1A: london });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);

  const farms = page.locator("#farms");
  const farmText = await farms.innerText();
  assert.match(
    farmText,
    /Ranked by how much the grid operator asked each farm to cut output, averaged over the half hour\./,
  );
  assert.match(farmText, /Offshore farms: sea area or nearest coast not listed\./);
  const table = farms.getByRole("table", { name: /Largest wind farm/ });
  const locationHeader = table.getByRole("columnheader", { name: "Location", exact: true });
  assert.equal(await locationHeader.count(), 1);
  assert.deepEqual(
    await Promise.all(
      [locationHeader, table.getByRole("cell", { name: "Offshore", exact: true }).first()].map((cell) =>
        cell.evaluate((el) => getComputedStyle(el).textAlign),
      ),
    ),
    ["left", "left"],
  );
  assert.deepEqual(
    await table
      .locator("tbody tr")
      .evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent.trim()))),
    [
      ["Seagreen", "Offshore", "1,005 MW"],
      ["Moray East", "Offshore", "700 MW"],
      ["Moray West", "Offshore", "660 MW"],
      ["Viking", "Scotland", "235 MW"],
      ["Triton Knoll", "Offshore", "120 MW"],
    ],
  );

  const waitlist = page.getByRole("button", { name: "Negative price alert waitlist", exact: true });
  assert.ok(await waitlist.isVisible());
  await waitlist.click();
  const dialog = page.getByRole("dialog", { name: "Join the negative price alert waitlist" });
  assert.ok(await dialog.isVisible());
  assert.ok(await dialog.getByRole("button", { name: "Join negative price alert waitlist", exact: true }).isVisible());
  await page.keyboard.press("Escape");

  const postcode = page.getByLabel(/Enter your GB postcode/);
  await postcode.scrollIntoViewIfNeeded();
  await postcode.fill("SW1A 1AA");
  await page.getByRole("button", { name: "Look up postcode" }).click();
  const heading = page.getByRole("heading", { name: "SW1A London" });
  await heading.waitFor();
  const title = await heading.boundingBox();
  const operator = await page.getByText("UK Power Networks", { exact: true }).boundingBox();
  assert.ok(title && operator);
  assert.ok(title.y >= 0 && title.y < 844 / 2, `postcode result heading should scroll into view, y=${title.y}`);
  assert.ok(operator.y > title.y && operator.y + operator.height <= 844, "postcode result details should be on screen");
  assert.deepEqual(errors, []);
});

await test("alerts dialog keeps Close beside the title on mobile", async (t) => {
  const { page, errors } = await dashboard(t, {}, windyHalfHour());
  for (const [width, height] of [
    [390, 844],
    [375, 667],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("https://capshock.live/");
    await page.getByRole("button", { name: "Negative price alert waitlist", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Join the negative price alert waitlist" });
    await dialog.waitFor();
    const title = await dialog.getByRole("heading", { name: "Join the negative price alert waitlist" }).boundingBox();
    const close = await dialog.getByRole("button", { name: "Close" }).boundingBox();
    const heading = await dialog.locator(".heading").boundingBox();
    assert.ok(title && close && heading, `missing boxes at ${width}px`);
    assert.ok(
      close.y < title.y + title.height && close.y + close.height > title.y,
      `Close must share the title row at ${width}px`,
    );
    assert.ok(close.x > title.x + title.width - 1, `Close must sit right of the title at ${width}px`);
    assert.ok(close.x > heading.x + heading.width / 2, `Close must sit on the right at ${width}px`);
    assert.ok(
      Math.abs(close.x + close.width - (heading.x + heading.width)) <= 1,
      `Close must align to the right edge at ${width}px`,
    );
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(errors, []);
});

await test("wind farm Location header keeps clear of Average reduction at 320px", async (t) => {
  const feeds = windyHalfHour([["T_WDNSO-1", "West of Duddon Sands unit 1", 900]]);
  const { page, errors } = await dashboard(t, {}, feeds);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  const table = page.getByRole("table", { name: /Largest wind farm/ });
  const metrics = await table.evaluate((tableEl) => {
    const headers = [...tableEl.querySelectorAll("thead th")];
    const location = headers.find((th) => th.textContent.trim() === "Location");
    const average = headers.find((th) => th.textContent.trim() === "Average reduction");
    const range = document.createRange();
    range.selectNodeContents(location);
    const locationRect = range.getBoundingClientRect();
    range.selectNodeContents(average);
    const averageRect = range.getBoundingClientRect();
    return {
      gap: averageRect.left - locationRect.right,
      paddingRight: parseFloat(getComputedStyle(location).paddingRight),
      name: tableEl.querySelector("tbody th")?.textContent.trim(),
    };
  });
  assert.equal(metrics.name, "West of Duddon Sands");
  assert.ok(metrics.gap >= 8, `Location header gap too small: ${metrics.gap}px`);
  assert.equal(metrics.paddingRight, 12);
  assert.deepEqual(errors, []);
});

async function submitPostcodeWithKeyboard(t, { hasTouch, width, height }) {
  const { page, errors } = await dashboard(t, {}, { ...windyHalfHour(), SW1A: london }, true, { hasTouch });
  await page.setViewportSize({ width, height });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  const postcode = page.getByLabel(/Enter your GB postcode/);
  await postcode.scrollIntoViewIfNeeded();
  await postcode.fill("SW1A 1AA");
  await postcode.press("Enter");
  const heading = page.getByRole("heading", { name: "SW1A London" });
  await heading.waitFor();
  const title = await heading.boundingBox();
  assert.ok(title, `result heading missing at ${width}x${height}`);
  assert.ok(
    await heading.evaluate((el) => el === document.activeElement),
    `result heading focused at ${width}x${height}`,
  );
  assert.ok(
    title.y >= 0 && title.y < height / 2,
    `result heading should scroll into view at ${width}x${height}, y=${title.y}`,
  );
  assert.ok(
    await page.getByText("UK Power Networks", { exact: true }).isVisible(),
    `result details visible at ${width}x${height}`,
  );
  assert.deepEqual(errors, []);
}

await test("postcode result comes into view on a narrow non-touch screen", async (t) => {
  await submitPostcodeWithKeyboard(t, { hasTouch: false, width: 390, height: 844 });
});

await test("postcode result comes into view on wide touch screens", async (t) => {
  await submitPostcodeWithKeyboard(t, { hasTouch: true, width: 1024, height: 768 });
});

await test("postcode result comes into view on a short wide touch screen", async (t) => {
  await submitPostcodeWithKeyboard(t, { hasTouch: true, width: 932, height: 430 });
});

await test("postcode results link to the matching guide and back to the lookup", async (t) => {
  const { page } = await dashboard(t);
  await page.goto("https://capshock.live/");
  const postcode = page.getByLabel(/Enter your GB postcode/);
  for (const [code, path] of [
    ["EH1 1YZ", "/region/south-scotland"],
    ["SW1A", "/region/london"],
  ]) {
    await postcode.fill(code);
    await postcode.press("Enter");
    await page.getByText("Gas standing charge").waitFor();
    const main = page.getByRole("main");
    assert.ok(await main.getByText("Typical gas and electricity bill", { exact: true }).isVisible());
    const link = main.getByRole("link", { name: /regional|price cap/i });
    assert.equal(await link.getAttribute("href"), path);
    await link.click();
    assert.equal(new URL(page.url()).pathname, path);
    if (path.endsWith("scotland")) {
      const guide = await main.innerText();
      assert.match(guide, /0 gCO₂\/kWh/);
      assert.match(guide, /100% wind/);
    }
    await main.getByRole("link", { name: "Look up your postcode" }).click();
    assert.ok(await postcode.evaluate((el) => el === document.activeElement));
  }
});

await test("London ranks its standing charge and compares wholesale with London rates", async (t) => {
  const { page } = await dashboard(t);
  await page.goto("https://capshock.live/region/london");
  assert.match(await page.getByRole("heading", { level: 1 }).innerText(), /London.*January 2027/);
  const guide = await page.getByRole("main").innerText();
  assert.match(guide, /lowest electricity standing charge/);
  assert.match(guide, /14 GB regions/);
  assert.match(guide, /26\.60 p\/kWh/);
  assert.match(guide, /25\.85 p\/kWh below/);
  assert.doesNotMatch(guide, /32\.69 p\/kWh/);
});

await test("known page URL variants redirect permanently to one canonical path", async (t) => {
  const { page } = await dashboard(t);
  // Playwright only intercepts the first request of a redirect chain.
  const server = createServer((req, res) => {
    void worker
      .fetch(new Request(origin + req.url), {})
      .then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
      })
      .catch((error) => res.destroy(error));
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  for (const variant of [
    "/region/london/",
    "/region/London",
    "/region/LONDON/",
    "/embed/",
    "/ofgem-price-cap-q1-2027/",
    "/UK-wholesale-electricity-price-today",
    "/GB-WIND-CURTAILMENT-LIVE/",
  ]) {
    const response = await page.goto(origin + variant + "?ref=link");
    const original = response.request().redirectedFrom();
    assert.ok(original, variant);
    assert.equal((await original.response()).status(), 301);
    assert.equal(page.url(), origin + variant.toLowerCase().replace(/\/$/, "") + "?ref=link");
  }
});

const bareHostOrUrl = /https?:\/\/|\b[a-z0-9-]+\.[a-z]{2,}\b/i;
const forbiddenCardText = /workers\.dev|matthewjohnston89|matt|johnston|capshock\.live/i;
const cardText = async (card) => (await card.locator("text").allTextContents()).join(" ").replace(/\s+/g, " ").trim();

await test("share card labels the price directly and gives wind held back in GW", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.setViewportSize({ width: 1200, height: 675 });
  await page.goto("https://capshock.live/api/card.svg");
  const card = page.locator("svg").first();
  const text = await cardText(card);
  assert.match(text, /CapShock Live/);
  assert.match(
    text,
    /The live GB wholesale electricity price for 17:00–17:30 UTC on 28 Dec 2026 is 7\.23 p\/kWh, 78% below the GB average Direct Debit rate of 32\.69 p\/kWh for Q1 2027\./,
  );
  assert.match(text, /Wholesale is not the household rate: the cap also covers networks and other costs\./);
  assert.match(text, /Wind held back/);
  assert.match(text, /2\.8 GW/);
  assert.doesNotMatch(text, forbiddenCardText);
  assert.doesNotMatch(text, bareHostOrUrl);
  assert.doesNotMatch(text, /Grid instructions|in 30 min/);
  const price = await page.getByText("7.23 p/kWh", { exact: true }).boundingBox();
  const qualifier = await page.getByText("Wholesale only", { exact: true }).boundingBox();
  assert.ok(qualifier.height >= 24 && qualifier.x >= price.x + price.width);
  assert.ok(qualifier.y < price.y + price.height && qualifier.y + qualifier.height > price.y);
});

await test("share card and modal image show CapShock Live and headline without workers.dev host", async (t) => {
  const { page, errors } = await dashboard(t, {}, windyHalfHour());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("https://capshock.live/");
  const dashboardHeadline = (await page.getByRole("heading", { level: 1 }).innerText()).replace(/\s+/g, " ").trim();

  const cardResponse = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/card.svg");
  await page.getByRole("button", { name: "Share card", exact: true }).click();
  const response = await cardResponse;
  assert.equal(response.status(), 200);
  const svg = await response.text();
  const modalSvgText = svg
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  assert.ok(modalSvgText.includes("CapShock Live"));
  assert.ok(modalSvgText.includes(dashboardHeadline), modalSvgText);
  assert.doesNotMatch(svg, forbiddenCardText);
  assert.doesNotMatch(modalSvgText, bareHostOrUrl);

  const img = page.locator("#share img");
  await img.waitFor();
  const loaded = await img.evaluate(async (el) => {
    await el.decode();
    return {
      complete: el.complete,
      width: el.naturalWidth,
      height: el.naturalHeight,
      src: el.getAttribute("src"),
    };
  });
  assert.deepEqual(loaded, {
    complete: true,
    width: 1200,
    height: 675,
    src: "/api/card.svg?at=2026-12-28T17%3A45%3A00Z",
  });

  await page.setViewportSize({ width: 1200, height: 675 });
  await page.goto("https://capshock.live/api/card.svg");
  const card = page.locator("svg").first();
  const renderedText = await cardText(card);
  assert.ok(renderedText.includes("CapShock Live"));
  assert.ok(renderedText.includes(dashboardHeadline), renderedText);
  assert.doesNotMatch(renderedText, forbiddenCardText);
  assert.doesNotMatch(renderedText, bareHostOrUrl);

  const layout = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll("svg > g text")].map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        text: el.textContent.trim().slice(0, 40),
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      };
    });
    const clipped = boxes.filter((b) => b.left < 0 || b.top < 0 || b.right > 1200 || b.bottom > 675);
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          overlaps.push([a.text, b.text]);
        }
      }
    }
    return { clipped, overlaps };
  });
  assert.deepEqual(layout, { clipped: [], overlaps: [] });
  assert.deepEqual(errors, []);
});

const boxesOverlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

await test("share card keeps the Ofgem cap label clear of the price trace when prices exceed the cap", async (t) => {
  const highPrices = [
    { ...mid, startTime: "2026-12-28T15:00:00Z", settlementPeriod: 31, price: 280 },
    { ...mid, startTime: "2026-12-28T15:30:00Z", settlementPeriod: 32, price: 350 },
    { ...mid, startTime: "2026-12-28T16:00:00Z", settlementPeriod: 33, price: 420 },
    { ...mid, startTime: "2026-12-28T16:30:00Z", settlementPeriod: 34, price: 402 },
    { ...mid, startTime: "2026-12-28T17:00:00Z", settlementPeriod: 35, price: 384 },
  ];
  const { page, errors } = await dashboard(t, {}, { MID: highPrices });
  await page.setViewportSize({ width: 1200, height: 675 });
  await page.goto("https://capshock.live/api/card.svg");

  const text = await cardText(page.locator("svg").first());
  assert.ok(text.includes("CapShock Live"));
  assert.match(text, /38\.40 p\/kWh, 17% above/);
  assert.doesNotMatch(text, forbiddenCardText);
  assert.doesNotMatch(text, bareHostOrUrl);

  const { texts, cap, trace, samples } = await page.evaluate(() => {
    const allTexts = [...document.querySelectorAll("svg > g text")].map((el) => ({
      text: el.textContent.trim(),
      ...el.getBoundingClientRect().toJSON(),
    }));
    return {
      texts: allTexts,
      cap: allTexts.find((item) => item.text.includes("1 Jan 2027 Ofgem cap")),
      trace: document.querySelector("path.trace").getBoundingClientRect().toJSON(),
      samples: [...document.querySelectorAll("rect.sample")].map((el) => el.getBoundingClientRect().toJSON()),
    };
  });
  const clipped = texts.filter((b) => b.left < 0 || b.top < 0 || b.right > 1200 || b.bottom > 675);
  const overlaps = [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      if (boxesOverlap(texts[i], texts[j])) overlaps.push([texts[i].text, texts[j].text]);
    }
  }
  const minSampleTop = Math.min(...samples.map((s) => s.top));
  assert.deepEqual(clipped, []);
  assert.deepEqual(overlaps, []);
  assert.equal(boxesOverlap(cap, trace), false);
  assert.equal(
    samples.some((s) => boxesOverlap(cap, s)),
    false,
  );
  assert.ok(cap.bottom < trace.top, `cap ${cap.bottom} >= trace ${trace.top}`);
  assert.ok(cap.bottom < minSampleTop, `cap ${cap.bottom} >= sample ${minSampleTop}`);
  assert.deepEqual(errors, []);
});

await test("share card stays readable inside the 390px phone dialog and exports matching PNG and SVG", async (t) => {
  const { page, errors } = await dashboard(t, {}, windyHalfHour());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  const dashboardHeadline = (await page.getByRole("heading", { level: 1 }).innerText()).replace(/\s+/g, " ").trim();

  const cardResponse = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/card.svg");
  await page.getByRole("button", { name: "Share card", exact: true }).click();
  const response = await cardResponse;
  assert.equal(response.status(), 200);
  const svg = await response.text();
  const svgText = svg
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  assert.ok(svgText.includes("CapShock Live"));
  assert.ok(svgText.includes(dashboardHeadline), svgText);
  assert.doesNotMatch(svg, forbiddenCardText);
  assert.doesNotMatch(svgText, bareHostOrUrl);

  const img = page.locator("#share img");
  await img.waitFor();
  const preview = await img.evaluate(async (el) => {
    await el.decode();
    const box = el.getBoundingClientRect();
    return {
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
      renderedWidth: box.width,
      renderedHeight: box.height,
      src: el.getAttribute("src"),
      dialogRight: el.closest("dialog").getBoundingClientRect().right,
      noOverflow: document.documentElement.scrollWidth <= innerWidth,
    };
  });
  assert.equal(preview.complete, true);
  assert.equal(preview.noOverflow, true);
  assert.ok(preview.dialogRight <= 390, `dialog overflowed 390px: ${preview.dialogRight}`);
  assert.ok(preview.renderedWidth >= 320 && preview.renderedWidth <= 390);
  await checkAccessibility(page);

  // Measure actual rendered CSS font sizes and geometry at the exact 390px dialog display width.
  const measurePage = await page.context().newPage();
  t.after(() => measurePage.close());
  const scale = preview.renderedWidth / preview.naturalWidth;
  await measurePage.setViewportSize({
    width: Math.ceil(preview.renderedWidth),
    height: Math.ceil(preview.renderedHeight),
  });
  await measurePage.setContent(
    `<!doctype html><style>body{margin:0}svg{display:block;width:${preview.renderedWidth}px;height:${preview.renderedHeight}px}</style>${svg}`,
  );
  const measured = await measurePage.evaluate(
    ({ width, height, ratio }) => {
      const texts = [...document.querySelectorAll("svg > g text")].map((el) => {
        const rect = el.getBoundingClientRect();
        const text = el.textContent.replace(/\s+/g, " ").trim();
        const sizes = [
          parseFloat(getComputedStyle(el).fontSize),
          ...[...el.querySelectorAll("tspan")].map((span) => parseFloat(getComputedStyle(span).fontSize)),
        ];
        return {
          text,
          minRenderedPx: Math.min(...sizes) * ratio,
          maxRenderedPx: Math.max(...sizes) * ratio,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        };
      });
      const clipped = texts.filter(
        (b) => b.left < -0.5 || b.top < -0.5 || b.right > width + 0.5 || b.bottom > height + 0.5,
      );
      const overlaps = [];
      for (let i = 0; i < texts.length; i++) {
        for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i];
          const b = texts[j];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
            overlaps.push([a.text.slice(0, 40), b.text.slice(0, 40)]);
          }
        }
      }
      const find = (pattern) => texts.find((item) => pattern.test(item.text));
      const brand = find(/^CapShock Live$/);
      return {
        clipped,
        overlaps,
        minRenderedPx: Math.min(...texts.map((item) => item.minRenderedPx)),
        brandPx: brand?.maxRenderedPx ?? 0,
        brandBoxHeight: brand ? brand.bottom - brand.top : 0,
        headlinePx: find(/GB wholesale electricity price/)?.maxRenderedPx ?? 0,
        caveatPx: find(/Wholesale is not the household rate/)?.minRenderedPx ?? 0,
        pricePx: find(/^7\.23\s*p\/kWh/)?.maxRenderedPx ?? 0,
        windPx: find(/2\.8 GW/)?.maxRenderedPx ?? 0,
      };
    },
    { width: preview.renderedWidth, height: preview.renderedHeight, ratio: scale },
  );
  assert.deepEqual(measured.clipped, []);
  assert.deepEqual(measured.overlaps, []);
  assert.ok(measured.brandPx >= 15, `brand too small on 390px phone: ${measured.brandPx.toFixed(1)}px`);
  assert.ok(
    measured.brandBoxHeight >= 15,
    `brand box too small on 390px phone: ${measured.brandBoxHeight.toFixed(1)}px`,
  );
  assert.ok(measured.headlinePx >= 13, `headline too small on 390px phone: ${measured.headlinePx.toFixed(1)}px`);
  assert.ok(measured.caveatPx >= 10, `caveat too small on 390px phone: ${measured.caveatPx.toFixed(1)}px`);
  assert.ok(measured.pricePx >= 28, `price too small on 390px phone: ${measured.pricePx.toFixed(1)}px`);
  assert.ok(measured.windPx >= 13, `metric value too small on 390px phone: ${measured.windPx.toFixed(1)}px`);
  assert.ok(
    measured.minRenderedPx >= 10,
    `smallest card text too small on 390px phone: ${measured.minRenderedPx.toFixed(1)}px`,
  );

  const previewUrl = new URL(preview.src, "https://capshock.live");
  previewUrl.searchParams.delete("at");
  const svgHref = new URL(await page.locator("#share .svg-link a").getAttribute("href"), "https://capshock.live");
  assert.equal(svgHref.pathname + svgHref.search, previewUrl.pathname + previewUrl.search);

  await page.getByRole("button", { name: "Copy image", exact: true }).click();
  await page.getByText(/Copied the PNG/).waitFor();
  const copied = await page.evaluate(async () => {
    const blob = await (await navigator.clipboard.read())[0].getType("image/png");
    const view = new DataView(await blob.arrayBuffer());
    return {
      signature: [...new Uint8Array(view.buffer, 0, 8)],
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  });
  assert.deepEqual(copied.signature, [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(copied.width >= 1000, `copied PNG should stay high resolution: ${copied.width}x${copied.height}`);
  assert.ok(
    Math.abs(copied.width / copied.height - preview.naturalWidth / preview.naturalHeight) < 0.01,
    `copied PNG aspect ratio ${copied.width}x${copied.height} does not match preview ${preview.naturalWidth}x${preview.naturalHeight}`,
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download PNG", exact: true }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "capshock.png");

  // Rotating to landscape switches to the 1200x675 widescreen card and rotating back restores the phone layout.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => document.querySelector("#share img").naturalWidth === 1200);
  assert.equal(await page.locator("#share .svg-link a").getAttribute("href"), "/api/card.svg");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#share img").naturalWidth < 1000);
  assert.deepEqual(errors, []);
});

await test("share dialog keeps actions and copy confirmation visible without scrolling on short, landscape and mid-width viewports", async (t) => {
  const { page, errors } = await dashboard(t, {}, windyHalfHour());
  const cases = [
    { width: 390, height: 664, minBrandPx: 14, minHeadlinePx: 12, checkCopyPayload: true, checkA11y: true },
    { width: 375, height: 667, minBrandPx: 14, minHeadlinePx: 12 },
    { width: 375, height: 553, minBrandPx: 11, minHeadlinePx: 9.5 },
    { width: 360, height: 640, minBrandPx: 13.5, minHeadlinePx: 11.5 },
    { width: 390, height: 844, minBrandPx: 15, minHeadlinePx: 13 },
    { width: 540, height: 720, minBrandPx: 15, minHeadlinePx: 13 },
    { width: 640, height: 844, minBrandPx: 15, minHeadlinePx: 13 },
    { width: 844, height: 390, minBrandPx: 16, minHeadlinePx: 11.5, checkCopyPayload: true, checkA11y: true },
    { width: 1280, height: 800, minBrandPx: 17, minHeadlinePx: 12 },
  ];
  for (const { width, height, minBrandPx, minHeadlinePx, checkCopyPayload, checkA11y } of cases) {
    await page.setViewportSize({ width, height });
    await page.goto("https://capshock.live/");
    await page.evaluate(() => document.fonts.ready);
    const cardResponse = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/card.svg");
    await page.getByRole("button", { name: "Share card", exact: true }).click();
    const svgMarkup = await (await cardResponse).text();
    const img = page.locator("#share img");
    await img.waitFor();
    const measure = () =>
      img.evaluate(async (el, markup) => {
        await el.decode();
        const dialog = el.closest("dialog");
        const dialogBox = dialog.getBoundingClientRect();
        const imgBox = el.getBoundingClientRect();
        const copy = dialog.querySelector("#copy").getBoundingClientRect();
        const png = dialog.querySelector("#png").getBoundingClientRect();
        const svgLink = dialog.querySelector(".svg-link a").getBoundingClientRect();
        const status = dialog.querySelector("[role=status]");
        const statusBox = status.getBoundingClientRect();
        const scale = imgBox.width / el.naturalWidth;
        const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
        const texts = [...doc.querySelectorAll("text")];
        const sizeOf = (pattern) =>
          Number(texts.find((node) => pattern.test(node.textContent ?? ""))?.getAttribute("font-size") ?? 0);
        return {
          scrollHeight: dialog.scrollHeight,
          clientHeight: dialog.clientHeight,
          scrollWidth: dialog.scrollWidth,
          clientWidth: dialog.clientWidth,
          dialogTop: dialogBox.top,
          dialogBottom: dialogBox.bottom,
          dialogRight: dialogBox.right,
          noOverflow: document.documentElement.scrollWidth <= innerWidth,
          imgRatioDiff: Math.abs(imgBox.width / imgBox.height - el.naturalWidth / el.naturalHeight),
          brandPx: sizeOf(/^CapShock Live$/) * scale,
          headlinePx: sizeOf(/GB wholesale electricity price/) * scale,
          controls: [
            ["Copy image", copy.top, copy.bottom],
            ["Download PNG", png.top, png.bottom],
            ["Download SVG", svgLink.top, svgLink.bottom],
          ],
          statusText: status.textContent ?? "",
          statusTop: statusBox.top,
          statusBottom: statusBox.bottom,
          statusHeight: statusBox.height,
        };
      }, svgMarkup);

    const assertFits = (result, phase) => {
      const label = `${width}x${height} (${phase})`;
      assert.equal(result.noOverflow, true, `${label}: horizontal page overflow`);
      assert.ok(result.dialogRight <= width + 0.5, `${label}: dialog right ${result.dialogRight} > ${width}`);
      assert.ok(
        result.scrollWidth <= result.clientWidth + 1,
        `${label}: dialog scrolls horizontally (${result.scrollWidth} > ${result.clientWidth})`,
      );
      assert.ok(
        result.scrollHeight <= result.clientHeight + 1,
        `${label}: dialog scrolls (${result.scrollHeight} > ${result.clientHeight})`,
      );
      assert.ok(result.imgRatioDiff < 0.01, `${label}: image aspect ratio distorted (${result.imgRatioDiff})`);
      for (const [name, top, bottom] of result.controls) {
        assert.ok(top >= result.dialogTop - 0.5, `${label}: ${name} above dialog (${top} < ${result.dialogTop})`);
        assert.ok(
          bottom <= result.dialogBottom + 0.5,
          `${label}: ${name} below visible dialog (${bottom} > ${result.dialogBottom})`,
        );
        assert.ok(bottom <= height + 0.5, `${label}: ${name} below viewport (${bottom} > ${height})`);
      }
      assert.ok(result.brandPx >= minBrandPx, `${label}: brand ${result.brandPx.toFixed(1)}px < ${minBrandPx}px`);
      assert.ok(
        result.headlinePx >= minHeadlinePx,
        `${label}: headline ${result.headlinePx.toFixed(1)}px < ${minHeadlinePx}px`,
      );
    };

    const beforeCopy = await measure();
    assertFits(beforeCopy, "before copy");

    await page.getByRole("button", { name: "Copy image", exact: true }).click();
    await page.getByText(/Copied the PNG to your clipboard\./).waitFor();

    const afterCopy = await measure();
    assertFits(afterCopy, "after copy");
    const label = `${width}x${height} (after copy)`;
    assert.match(afterCopy.statusText, /Copied the PNG to your clipboard\./, label);
    assert.ok(afterCopy.statusHeight > 0, `${label}: confirmation status has zero height`);
    assert.ok(
      afterCopy.statusTop >= afterCopy.dialogTop - 0.5,
      `${label}: confirmation above dialog (${afterCopy.statusTop} < ${afterCopy.dialogTop})`,
    );
    assert.ok(
      afterCopy.statusBottom <= afterCopy.dialogBottom + 0.5,
      `${label}: confirmation below visible dialog (${afterCopy.statusBottom} > ${afterCopy.dialogBottom})`,
    );
    assert.ok(
      afterCopy.statusBottom <= height + 0.5,
      `${label}: confirmation below viewport (${afterCopy.statusBottom} > ${height})`,
    );
    assert.ok(
      Math.abs(afterCopy.controls[0][1] - beforeCopy.controls[0][1]) <= 1,
      `${label}: Copy image shifted vertically (${beforeCopy.controls[0][1]} -> ${afterCopy.controls[0][1]})`,
    );
    if (checkCopyPayload) {
      const sig = await page.evaluate(async () => {
        const blob = await (await navigator.clipboard.read())[0].getType("image/png");
        return [...new Uint8Array(await blob.arrayBuffer(), 0, 8)];
      });
      assert.deepEqual(sig, [137, 80, 78, 71, 13, 10, 26, 10], label);
    }
    if (checkA11y) await checkAccessibility(page);
  }
  assert.deepEqual(errors, []);
});

await test("keyboard, mobile lookup, refresh recovery and share card", async (t) => {
  const { page, errors, network } = await dashboard(t);
  await page.goto("https://capshock.live/");
  await page.evaluate(() => document.fonts.ready);
  await checkAccessibility(page);
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const reading = page.getByRole("main").locator("data").first();
    const type = await reading.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.fontFamily, style.fontWeight, style.fontVariantNumeric, style.fontFeatureSettings];
    });
    assert.match(type[0], /Paper Mono/);
    assert.equal(type[1], "500");
    assert.match(type[2], /tabular-nums/);
    for (const feature of ["zero", "liga", "calt"]) assert.ok(type[3].includes('"' + feature + '" 0'));
    const chart = page.getByRole("img", { name: /half-hourly wholesale/ });
    assert.ok(await chart.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    const bounds = await page.evaluate(() => {
      const main = document.querySelector("main");
      const box = (sel) => main.querySelector(sel).getBoundingClientRect();
      return {
        rates: box("#lookup").bottom,
        heading: box(".region h2").top - box(".prices h2").top,
        bill: box(".cap span").bottom,
        edge: box(".plot").right - box(".prices").right,
      };
    });
    assert.equal(bounds.edge, 0);
    if (width === 1280) assert.equal(bounds.heading, 0);
    assert.ok(bounds.bill <= height && bounds.rates <= height);
    await page
      .getByText(/Typical gas and electricity bill.*Oct–Dec 2026/, { exact: false })
      .first()
      .waitFor();
    await button("Export").click();
    const field = page.getByLabel("Live iframe");
    assert.ok((await field.inputValue()).includes('src="' + publicOrigin + '/embed"'));
    const fit = await field.evaluate((el) => {
      return (
        el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight &&
        el.getBoundingClientRect().bottom <
          el.closest("dialog").querySelector('a[href="/embed"]').getBoundingClientRect().top
      );
    });
    assert.ok(fit, "The entire iframe must fit above Preview embed");
    await button("Copy embed code").click();
    await page.getByText("Embed code copied.").waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await field.inputValue());
    await checkAccessibility(page);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const alerts = button("Negative price alert waitlist");
  await alerts.press("Enter");
  await checkAccessibility(page);
  const email = page.getByLabel("Email address");
  assert.ok(await email.evaluate((el) => el === document.activeElement));
  await email.fill("a".repeat(190) + "@example.org");
  await button("Join negative price alert waitlist").click();
  await page.getByText(/64 characters/).waitFor();
  assert.equal(await email.getAttribute("aria-invalid"), "true");
  await email.fill("reader@example.org");
  await button("Join negative price alert waitlist").click();
  await page.getByText(/couldn't save/).waitFor();
  assert.equal(await email.inputValue(), "reader@example.org");
  await button("£7/month").click();
  await page.getByText(/isn't configured/).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await alerts.evaluate((el) => el === document.activeElement));
  await button("Price table").click();
  await page.getByRole("cell", { name: "7.23" }).waitFor();
  await button("Share card").click();
  await button("Copy image").click();
  await page.getByText(/Copied the PNG/).waitFor();
  assert.equal(await page.evaluate(async () => (await navigator.clipboard.read())[0].types[0]), "image/png");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 780 });
  const postcode = page.getByLabel(/Enter your GB postcode/);
  await button("Look up postcode").click();
  await page.getByText(/Enter a postcode such/).waitFor();
  await postcode.fill("<b>test</b>");
  await postcode.press("Enter");
  assert.equal(await postcode.getAttribute("aria-invalid"), "true");
  await postcode.fill("BT1 5GS");
  await postcode.press("Enter");
  await page.getByText(/Ofgem price cap does not apply in Northern Ireland/).waitFor();
  const lookup = page.waitForRequest("**/api/regional?postcode=EH1");
  await postcode.fill("EH1 1YZ");
  await button("Look up postcode").click();
  await lookup;
  await page.getByRole("heading", { name: "EH1 South Scotland" }).waitFor();
  await page.getByText("Electricity standing charge").waitFor();
  await page.getByText("Gas standing charge").waitFor();
  await page.getByText("32.57 p/kWh", { exact: true }).waitFor();
  await page.getByText("+£445/yr").waitFor();
  await checkAccessibility(page);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  network(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByText("Stale", { exact: true }).waitFor();
  assert.match(await page.getByRole("heading", { level: 1 }).innerText(), /last recorded/);
  network(true);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByRole("main").getByText("Live", { exact: true }).waitFor();
  assert.match(await page.getByRole("heading", { level: 1 }).innerText(), /live GB wholesale/);
  assert.equal(await postcode.inputValue(), "EH1 1YZ");
  assert.equal(await button("Price table").getAttribute("aria-pressed"), "true");
  await page.goto("https://capshock.live/embed");
  await checkAccessibility(page);
  assert.deepEqual(errors, []);
});

await test("Range links retain gaps and Pro return activates alerts and exports", async (t) => {
  const db = database(t);
  const env = { ALERTS: db, STRIPE_TEST_SECRET_KEY: "sk_test_" + crypto.randomUUID() };
  const prices = [];
  const { page, errors } = await dashboard(t, env, { MID: prices });
  page.setDefaultTimeout(6000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/?range=7d");
  await page.getByText("No prices in this range").first().waitFor();
  prices.push(mid);
  await page.reload();
  await page.getByText("1 of 336 prices").waitFor();
  assert.equal(await page.locator(".sample").count(), 1);
  for (const [start, price] of [
    ["2026-12-23T00:00:00Z", 50],
    ["2026-12-27T00:00:00Z", null],
    ["2026-12-28T00:00:00Z", 80],
  ]) {
    db.prepare(
      "INSERT INTO settlement_periods(start_time,settlement_date,settlement_period,price_gbp_mwh,source,updated_at) VALUES (?,?,1,?,'Elexon BMRS',CURRENT_TIMESTAMP)",
    )
      .bind(start, start.slice(0, 10), price)
      .run();
  }
  for (const [range, coverage] of [
    ["30d", "3 of 1440 prices"],
    ["24h", "2 of 48 prices"],
    ["7d", "3 of 336 prices"],
  ]) {
    await page.getByRole("link", { name: range, exact: true }).click();
    await page.waitForURL("**/?range=" + range);
    await page.getByText(coverage).waitFor();
    if (range !== "24h") await page.getByText("Prices in this range start on 23 December.").waitFor();
    assert.equal(await page.locator(".range [aria-current]").textContent(), range);
    assert.doesNotMatch(await page.locator(".trace").getAttribute("d"), /L/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const snippet = page.getByLabel("Live iframe");
  assert.ok((await snippet.inputValue()).includes('/embed?range=7d"'));
  const preview = page.getByRole("link", { name: "Preview embed" });
  assert.equal(await preview.getAttribute("href"), "/embed?range=7d");
  assert.ok(await snippet.evaluate((el) => el.clientHeight >= el.scrollHeight && el.clientWidth >= el.scrollWidth));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Price table" }).click();
  const refreshed = page.waitForResponse("**/?range=7d&view=table");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await refreshed;
  await page.getByRole("cell", { name: "23 Dec 00:00" }).waitFor();
  await page.getByLabel(/Enter your GB postcode/).fill("SW1A");
  await page.getByRole("button", { name: "Look up postcode" }).click();
  await page.getByText("33.08 p/kWh", { exact: true }).waitFor();
  await page.getByText(/postcode estimate/).waitFor();
  await checkAccessibility(page);

  const session = "cs_test_" + crypto.randomUUID().replaceAll("-", "");
  db.prepare(
    "INSERT INTO pro_entitlements(stripe_session_id,plan,access_token) VALUES (?,'yearly',lower(hex(randomblob(32))))",
  )
    .bind(session)
    .run();
  await page.goto("https://capshock.live/?pro_session=" + session);
  await page.waitForURL("https://capshock.live/");
  await page.getByRole("button", { name: "Price alerts" }).click();
  await page.getByLabel("Alert below").fill("8");
  await page.getByRole("button", { name: "Save alert" }).click();
  await page.getByText("Alert set below 8 p/kWh.").waitFor();
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await page.reload();
  await page
    .getByRole("alert")
    .getByText(/Price alert/)
    .waitFor();
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("link", { name: "History CSV" }).waitFor();
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Price alerts" }).click();
  await page.getByRole("button", { name: "Turn off" }).click();
  await page.getByText("Alerts are off.").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#alarm").textContent(), "");
  assert.deepEqual(errors, []);
});

await test("inspect negative and isolated prices by pointer, touch, keyboard and table", async (t) => {
  const previous = { ...mid, startTime: "2026-12-28T16:00:00Z", price: -2.5 };
  const { page, errors } = await dashboard(
    t,
    {},
    {
      MID: [previous, mid],
      BOALF: Array.from({ length: 32 }, (_, i) => ({
        soFlag: true,
        bmUnit: "T_VKNGW-1",
        acceptanceNumber: 100 + i,
        acceptanceTime: "2026-12-28T17:30:00Z",
        timeFrom: "2026-12-28T17:30:00Z",
        timeTo: "2026-12-28T17:45:00Z",
        levelFrom: 12,
        levelTo: 12,
      })),
    },
  );
  page.setDefaultTimeout(5000);
  await page.goto("https://capshock.live/");
  const plot = page.locator(".plot");
  assert.ok(
    await plot
      .locator(".zero-line")
      .evaluate(
        (line) => line.getBoundingClientRect().width > 0 && getComputedStyle(line).stroke === "rgb(149, 155, 159)",
      ),
  );
  await page.getByText(/1 negative half-hour/).waitFor();
  const out = plot.locator("output");
  await plot.locator(".sample").last().hover();
  await out.getByText(/7.228/).waitFor();
  assert.match(await out.innerText(), /17:00 UTC/);
  assert.match(await out.innerText(), /72.28 £\/MWh/);
  await plot.focus();
  await plot.press("ArrowLeft");
  await out.getByText("-0.25 p/kWh", { exact: true }).waitFor();
  await checkAccessibility(page);
  await plot.press("Escape");
  assert.ok(await out.isHidden());
  await page.setViewportSize({ width: 390, height: 844 });
  await plot.locator(".sample").first().tap();
  await out.getByText("-0.25 p/kWh", { exact: true }).waitFor();
  await plot.locator(".crosshair").waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Price table").click();
  const cells = page.locator("#settlements tr");
  assert.deepEqual(await cells.first().locator("td").allTextContents(), ["28 Dec 17:00", "72.28", "7.23"]);
  assert.deepEqual(await cells.last().locator("td").allTextContents(), ["28 Dec 16:00", "-2.50", "-0.25"]);
  await button("View technical log").click();
  await checkAccessibility(page);
  const last = page.locator("#records tr").last();
  assert.equal(await page.locator("#records tr").count(), 32);
  await last.scrollIntoViewIfNeeded();
  assert.ok(
    await last.evaluate(
      (row) => row.getBoundingClientRect().bottom <= row.closest(".scroll").getBoundingClientRect().bottom,
    ),
  );
  assert.deepEqual(errors, []);
});

await test("the public guides work through ordinary links with no script bundle, at desktop and mobile widths", async (t) => {
  const { page, errors } = await dashboard(t);
  await page.goto("https://capshock.live/");
  await page.locator('footer a[href="/region/london"]').click();
  for (const path of [
    "/region/london",
    "/ofgem-price-cap-q1-2027",
    "/uk-wholesale-electricity-price-today",
    "/gb-wind-curtailment-live",
  ]) {
    if (new URL(page.url()).pathname !== path) await page.locator('footer a[href="' + path + '"]').click();
    assert.equal(new URL(page.url()).pathname, path);
    assert.equal(await page.locator("script:not([type='application/ld+json'])").count(), 0);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + " " + width);
      if (width === 390) await checkAccessibility(page);
    }
  }
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Home").click();
  await page.getByRole("button", { name: "Negative price alert waitlist" }).waitFor();
  assert.deepEqual(errors, []);
});

await test("without JavaScript the dashboard exposes its table, regional directory and downloads", async (t) => {
  const { page } = await dashboard(t, {}, {}, false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/");
  assert.ok(await page.locator("#settlements").isVisible());
  for (const [source, url, stamp] of [
    [/Elexon BMRS/, "https://bmrs.elexon.co.uk/", "17:40 UTC"],
    [/NESO/, "https://carbonintensity.org.uk/", "17:00–17:30 UTC"],
  ]) {
    const link = page.getByRole("main").getByRole("link", { name: source });
    assert.ok(await link.isVisible());
    assert.equal(await link.getAttribute("href"), url);
    assert.ok((await link.innerText()).includes(stamp));
  }
  assert.equal(await page.getByRole("button").count(), 0);
  assert.equal(await page.getByRole("link", { name: "share card" }).getAttribute("href"), "/api/card.svg");
  await page.getByRole("link", { name: "regional rates table" }).click();
  assert.equal(await page.locator(".matrix tbody tr").count(), 14);
  await page.getByRole("table").getByText("London", { exact: true }).click();
  assert.match(await page.locator("main").innerText(), /33\.08 p\/kWh/);
  await page.goto(publicOrigin + "/embed");
  assert.ok(await page.getByRole("link", { name: /full dashboard/i }).isVisible());
});

await test("alert waitlist signup, pricing, Stripe test-mode checkout to Pro return, and reload persistence", async (t) => {
  const db = database(t);
  const testKey = "rk_test_" + crypto.randomUUID();
  const env = { ALERTS: db, STRIPE_TEST_SECRET_KEY: testKey };
  const { page, errors } = await dashboard(t, env);
  const sessionId = "cs_test_" + crypto.randomUUID().replaceAll("-", "");
  const prevFetch = globalThis.fetch;
  let stripeCalls = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === "https://api.stripe.com/v1/checkout/sessions") {
      stripeCalls++;
      assert.equal(init?.headers?.Authorization, "Bearer " + testKey);
      return Response.json({ id: sessionId, livemode: false, url: "https://checkout.stripe.com/c/pay/" + sessionId });
    }
    return prevFetch(input, init);
  });
  await page.route("https://checkout.stripe.com/c/pay/**", (route) => {
    db.prepare(
      "INSERT INTO pro_entitlements(stripe_session_id,plan,access_token) VALUES (?,'monthly',lower(hex(randomblob(32))))",
    )
      .bind(sessionId)
      .run();
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body: '<meta http-equiv="refresh" content="0;url=https://capshock.live/?pro_session=' + sessionId + '">',
    });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("https://capshock.live/");
  await page.getByRole("button", { name: "Negative price alert waitlist", exact: true }).click();
  await page.getByLabel("Email address").fill("reader@example.org");
  await page.getByRole("button", { name: "Join negative price alert waitlist", exact: true }).click();
  await page.getByText(/on the list/i).waitFor();
  const saved = db.prepare("SELECT email FROM alert_signups WHERE email = ?").bind("reader@example.org").first();
  assert.equal(saved?.email, "reader@example.org");
  const monthlyBtn = page.getByRole("button", { name: "£7/month", exact: true });
  const yearlyBtn = page.getByRole("button", { name: "£19/year Early Pass", exact: true });
  assert.ok(await monthlyBtn.isVisible());
  assert.ok(await yearlyBtn.isVisible());
  const returned = page.waitForRequest((req) => req.url().includes("pro_session=" + sessionId));
  await monthlyBtn.click();
  await returned;
  await page.waitForURL("https://capshock.live/");
  assert.equal(stripeCalls, 1);
  await page.getByRole("button", { name: "Price alerts", exact: true }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Price alerts", exact: true }).waitFor();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("link", { name: "History CSV", exact: true }).waitFor();
  await checkAccessibility(page);
  assert.deepEqual(errors, []);
});

await test("iPhone controls stay at least 16px on the dashboard and in every dialog after rotation", async (t) => {
  const { page } = await dashboard(t);
  await page.goto("https://capshock.live/");
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable\s*=\s*(?:no|0)/i);
  const small = [];
  for (const width of [390, 844]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 390 });
    const postcode = page.getByLabel(/Enter your GB postcode/);
    await postcode.focus();
    assert.ok(await postcode.isVisible());
    for (const action of [
      null,
      "Export",
      "Negative price alert waitlist",
      "Share card",
      "About the price cap",
      "View technical log",
    ]) {
      if (action) await page.getByRole("button", { name: action, exact: true }).click();
      const scope = action ? page.getByRole("dialog") : page;
      const controls = scope.locator(":is(input, select, textarea, button):visible");
      const sizes = await controls.evaluateAll((nodes) =>
        nodes.map((el) => [
          el.id || el.name || el.ariaLabel || el.textContent.trim(),
          parseFloat(getComputedStyle(el).fontSize),
        ]),
      );
      assert.ok(sizes.length, action);
      if (action === "Export") assert.ok(await scope.getByLabel("Live iframe").isVisible());
      for (const [name, size] of sizes)
        if (size < 16) small.push(`${width}px ${action ?? "dashboard"} ${name} = ${size}px`);
      if (action) await page.keyboard.press("Escape");
    }
  }
  assert.deepEqual(small, []);
});

await test("the headline leads the page, controls fit a fingertip and doubled text reflows", async (t) => {
  const { page } = await dashboard(t, {}, { ...windyHalfHour(), SW1A: london });
  await page.goto("https://capshock.live/?postcode=SW1A");
  await page.getByRole("heading", { name: "SW1A London" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const typography = await page.evaluate(() => {
      const h1 = document.querySelector("h1");
      const style = getComputedStyle(h1);
      return {
        size: parseFloat(style.fontSize),
        weight: Number(style.fontWeight),
        h2: parseFloat(getComputedStyle(document.querySelector("h2")).fontSize),
        colour: style.color,
        ink: getComputedStyle(document.body).color,
        top: h1.getBoundingClientRect().top,
        bottom: document.querySelector("header nav").getBoundingClientRect().bottom,
      };
    });
    assert.ok(typography.size >= typography.h2 && typography.weight >= 600);
    assert.equal(typography.colour, typography.ink);
    if (width < 400) assert.ok(typography.top >= typography.bottom);
    const undersized = await page
      .locator("button:visible, input:visible, nav a:visible, main a:visible")
      .evaluateAll((nodes) =>
        nodes.flatMap((el) => {
          const box = el.getBoundingClientRect();
          return box.width < 44 || box.height < 44 ? [el.textContent || el.id] : [];
        }),
      );
    assert.deepEqual(undersized, [], String(width));
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    const fit = await page.evaluate(() => {
      const main = document.querySelector("main");
      const box = (sel) => main.querySelector(sel).getBoundingClientRect();
      return {
        page: document.documentElement.scrollWidth <= innerWidth,
        date: box(".xtick.first").bottom <= box("#negative").top,
        cap: box(".reference").top >= box(".range").bottom,
        fuels: [...document.querySelectorAll("#mix li data")].every(
          (e) => e.getBoundingClientRect().right <= box("#mix").right + 1,
        ),
      };
    });
    assert.deepEqual(fit, { page: true, date: true, cap: true, fuels: true }, String(width));
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  }
});

await test("the exported iframe fits all licence credits without scrolling on a windy day", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.goto("https://capshock.live/");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const snippet = await page.getByLabel("Live iframe").inputValue();
  await page.route("https://news.example/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<style>body {margin:0}iframe{border:0}</style>" + snippet }),
  );
  await page.goto("https://news.example/");
  const frame = page.frameLocator("iframe");
  const credits = frame.getByRole("contentinfo");
  await credits.waitFor();
  const dashboardLink = frame.getByRole("link", { name: /full dashboard/i });
  assert.ok(await dashboardLink.isVisible());
  assert.equal(await dashboardLink.evaluate((el) => el.href), publicOrigin + "/");
  assert.equal(await dashboardLink.getAttribute("target"), "_blank");
  await credits.evaluate(() => document.fonts.ready);
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const size of ["", "200%"]) {
      await credits.evaluate((el, value) => (el.ownerDocument.documentElement.style.fontSize = value), size);
      assert.ok(await credits.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight), width + " " + size);
    }
    for (const source of ["Elexon Limited", "NESO (CC BY 4.0)", "Ofgem Q1 2027"])
      assert.ok(await credits.getByText(source).isVisible());
  }
});
