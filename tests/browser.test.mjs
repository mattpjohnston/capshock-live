import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { database } from "./database.mjs";
import { setup, get } from "./feeds.mjs";

async function checkAccessibility(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    [],
  );
}
async function dashboard(t, env = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  setup(t);
  let offline = false;
  await page.route("https://capshock.live/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (offline) return route.abort();
    if (/^\/(?:app.js|style.css|favicon.ico|fonts\/\w+.woff2)$/.test(url.pathname)) {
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
    await checkAccessibility(page);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const alerts = button("Get alerts");
  await alerts.press("Enter");
  await checkAccessibility(page);
  const email = page.getByLabel("Email address");
  assert.ok(await email.evaluate((el) => el === document.activeElement));
  await email.fill("reader@example.org");
  await button("Sign up for alerts").click();
  await page.getByText(/couldn't save/).waitFor();
  assert.equal(await email.inputValue(), "reader@example.org");
  await button("£7/month").click();
  await page.getByText(/isn't configured/).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await alerts.evaluate((el) => el === document.activeElement));
  await button("Price table").click();
  await page.getByRole("cell", { name: "7.228" }).waitFor();
  await button("Share card").click();
  await button("Copy image").click();
  await page.getByText(/Copied the PNG/).waitFor();
  assert.equal(await page.evaluate(async () => (await navigator.clipboard.read())[0].types[0]), "image/png");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 780 });
  const postcode = page.getByLabel("Outward postcode");
  await postcode.fill("BT1");
  await postcode.press("Enter");
  await page.getByText(/Northern Ireland/).waitFor();
  await postcode.fill("EH1");
  await button("Look up postcode").click();
  await page.getByText(/South Scotland/).waitFor();
  await page.getByText("32.57 p/kWh").waitFor();
  await page.getByText("+£445/yr").waitFor();
  await checkAccessibility(page);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  network(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByText("Stale", { exact: true }).waitFor();
  network(true);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByRole("main").getByText("Live", { exact: true }).waitFor();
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
  await page.getByLabel("Outward postcode").fill("SW1A");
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
