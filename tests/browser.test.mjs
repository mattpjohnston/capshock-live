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
    if (/^\/(?:app.js|style.css|wind.svg|fonts\/\w+.woff2)$/.test(url.pathname)) {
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
