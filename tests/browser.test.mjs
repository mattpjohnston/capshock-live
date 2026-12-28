import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { setup, get } from "./feeds.mjs";

async function checkAccessibility(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    [],
  );
}
await test("keyboard, mobile lookup, refresh recovery and share card", async (t) => {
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
    const response = await get(
      url.pathname + url.search,
      {},
      {
        method: req.method(),
        headers: req.headers(),
        body: req.postData(),
      },
    );
    return route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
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
  await checkAccessibility(page);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  offline = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByText("Stale", { exact: true }).waitFor();
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByRole("main").getByText("Live", { exact: true }).waitFor();
  assert.equal(await postcode.inputValue(), "EH1");
  assert.equal(await button("Price table").getAttribute("aria-pressed"), "true");
  await page.goto("https://capshock.live/embed");
  await checkAccessibility(page);
  assert.deepEqual(errors, []);
});
