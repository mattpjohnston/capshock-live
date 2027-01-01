import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { database } from "./database.mjs";
import { setup, get, mid, worker } from "./feeds.mjs";

async function checkAccessibility(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    [],
  );
}
async function dashboard(t, env = {}, feeds = {}, javaScriptEnabled = true) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    javaScriptEnabled,
    permissions: ["clipboard-read", "clipboard-write"],
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  setup(t, feeds);
  let offline = false;
  await page.route("https://capshock.live/**", async (route) => {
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
  });
  return {
    page,
    errors,
    network: (available) => {
      offline = !available;
    },
  };
}
function windyHalfHour() {
  const wind = [
    ["T_MOWEO-1", "Moray East OWF1", 700],
    ["T_MOWWO-1", "Moray West OWF1", 660],
    ["T_VKNGW-1", "Viking Energy Windfarm BMU-1", 120],
    ["T_VKNGW-2", "Viking Energy Windfarm BMU-2", 115],
    ["T_TKNEW-1", "Triton Knoll OSP East 1", 60],
    ["T_TKNWW-1", "Triton Knoll OSP west 1", 60],
    ["T_HAGHW-2", "Hagshaw Repower 2", 80],
    ...[170, 169, 168, 167, 166, 165].map((mw, i) => ["T_SGRWO-" + (i + 1), "Seagreen1 Offshore WF " + (i + 1), mw]),
  ];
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

await test("the first screen explains wholesale and the January rise, with one retail rate and waitlist", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.goto("https://capshock.live/");
  const title = await page.getByRole("heading", { level: 1 }).innerText();
  assert.match(title, /live GB wholesale electricity price/i);
  assert.match(title, /Ofgem/);
  assert.match(title, /26%/);
  assert.match(title, /1 January 2027/);
  const text = await page.getByRole("main").innerText();
  assert.match(title, /78% below the retail rate/);
  assert.match(text, /Wholesale only/);
  assert.equal(text.match(/32\.69\s*p\/kWh/g)?.length, 1);
  assert.equal(await page.getByRole("button", { name: /waitlist/i }).count(), 1);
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
    "Viking Energy",
    "Triton Knoll",
  ]);
  assert.deepEqual(await farms.getByRole("cell").allTextContents(), [
    "1,005 MW",
    "700 MW",
    "660 MW",
    "235 MW",
    "120 MW",
  ]);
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

await test("known regional URL variants redirect permanently to one canonical path", async (t) => {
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
  for (const variant of ["london/", "London", "LONDON/"]) {
    const response = await page.goto(origin + "/region/" + variant + "?ref=link");
    const original = response.request().redirectedFrom();
    assert.ok(original, variant);
    assert.equal((await original.response()).status(), 301);
    assert.equal(page.url(), origin + "/region/london?ref=link");
  }
});

await test("share card labels the price directly and gives wind held back in GW", async (t) => {
  const { page } = await dashboard(t, {}, windyHalfHour());
  await page.setViewportSize({ width: 1200, height: 675 });
  await page.goto("https://capshock.live/api/card.svg");
  const card = page.locator("svg").first();
  const text = await card.textContent();
  assert.match(text, /Wind held back/);
  assert.match(text, /2\.8 GW/);
  assert.doesNotMatch(text, /Grid instructions|in 30 min/);
  const price = await page.getByText(/7\.23 p\/kWh/).boundingBox();
  const qualifier = await page.getByText("Wholesale only", { exact: true }).boundingBox();
  assert.ok(qualifier.height >= 24 && qualifier.x >= price.x + price.width);
  assert.ok(qualifier.y < price.y + price.height && qualifier.y + qualifier.height > price.y);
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
    const fit = await field.evaluate((el) => {
      el.value = el.value.replace(location.origin, "https://capshock-live.matthewjohnston89.workers.dev");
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
  const alerts = button("Join alert waitlist");
  await alerts.press("Enter");
  await checkAccessibility(page);
  const email = page.getByLabel("Email address");
  assert.ok(await email.evaluate((el) => el === document.activeElement));
  await email.fill("a".repeat(190) + "@example.org");
  await button("Join waitlist").click();
  await page.getByText(/64 characters/).waitFor();
  assert.equal(await email.getAttribute("aria-invalid"), "true");
  await email.fill("reader@example.org");
  await button("Join waitlist").click();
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
  await page.getByText(/Northern Ireland/).waitFor();
  const lookup = page.waitForRequest("**/api/regional?postcode=EH1");
  await postcode.fill("EH1 1YZ");
  await button("Look up postcode").click();
  await lookup;
  await page.getByText(/South Scotland/).waitFor();
  await page.getByText("Electricity standing charge").waitFor();
  await page.getByText("Gas standing charge").waitFor();
  await page.getByText("32.57 p/kWh").waitFor();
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
  assert.equal(await postcode.inputValue(), "EH1");
  assert.equal(await button("Price table").getAttribute("aria-pressed"), "true");
  await page.goto("https://capshock.live/embed");
  await checkAccessibility(page);
  assert.deepEqual(errors, []);
});

await test("Range links retain gaps and Pro return activates alerts and exports", async (t) => {
  const db = database(t);
  const env = { ALERTS: db, STRIPE_TEST_SECRET_KEY: "sk_test_" + crypto.randomUUID() };
  const { page, errors } = await dashboard(t, env);
  page.setDefaultTimeout(6000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/?range=7d");
  await page.getByText("No prices in this range").first().waitFor();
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
    ["30d", "2 of 1440 prices"],
    ["24h", "1 of 48 prices"],
    ["7d", "2 of 336 prices"],
  ]) {
    await page.getByRole("link", { name: range, exact: true }).click();
    await page.waitForURL("**/?range=" + range);
    await page.getByText(coverage).waitFor();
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
  const refreshed = page.waitForResponse("**/?range=7d");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await refreshed;
  await page.getByRole("cell", { name: "12-23 00:00" }).waitFor();
  await page.getByLabel(/Enter your GB postcode/).fill("SW1A");
  await page.getByText("33.08 p/kWh").waitFor();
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
  await out.getByText(/-0.250/).waitFor();
  await checkAccessibility(page);
  await plot.press("Escape");
  assert.ok(await out.isHidden());
  await page.setViewportSize({ width: 390, height: 844 });
  await plot.locator(".sample").first().tap();
  await out.getByText(/-0.250/).waitFor();
  await plot.locator(".crosshair").waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Price table").click();
  const cells = page.locator("#settlements tr");
  assert.deepEqual(await cells.first().locator("td").allTextContents(), ["17:00", "72.28", "7.23"]);
  assert.deepEqual(await cells.last().locator("td").allTextContents(), ["16:00", "-2.50", "-0.25"]);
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
  await page.getByRole("button", { name: "Join alert waitlist" }).waitFor();
  assert.deepEqual(errors, []);
});

await test("without JavaScript the dashboard exposes its table, regional directory and downloads", async (t) => {
  const { page } = await dashboard(t, {}, {}, false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://capshock.live/");
  assert.ok(await page.locator("#settlements").isVisible());
  assert.equal(await page.getByRole("button").count(), 0);
  assert.equal(await page.getByRole("link", { name: "share card" }).getAttribute("href"), "/api/card.svg");
  await page.getByRole("link", { name: "regional rates table" }).click();
  assert.equal(await page.locator(".matrix tbody tr").count(), 14);
  await page.getByRole("table").getByText("London", { exact: true }).click();
  assert.match(await page.locator("main").innerText(), /33\.08 p\/kWh/);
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
  await page.getByRole("button", { name: "Join alert waitlist", exact: true }).click();
  await page.getByLabel("Email address").fill("reader@example.org");
  await page.getByRole("button", { name: "Join waitlist", exact: true }).click();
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
