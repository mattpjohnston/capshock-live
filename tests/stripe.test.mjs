import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { database } from "./database.mjs";
import { get, setup } from "./feeds.mjs";

const post = (path, body, env, headers = {}) =>
  get(path, env, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

const testKey = () => "rk_test_" + crypto.randomUUID();
const liveKey = () => "rk_live_" + crypto.randomUUID();
const signingSecret = () => "whsec_" + crypto.randomUUID();
const id = (mode) => "cs_" + mode + "_capshock_fixture";
const signature = (raw, secret, timestamp = Math.floor(Date.now() / 1000)) => {
  const digest = createHmac("sha256", secret)
    .update(timestamp + "." + raw)
    .digest("hex");
  return "t=" + timestamp + ",v1=" + digest;
};

function checkoutEvent(override = {}, type = "checkout.session.completed") {
  return {
    type,
    livemode: true,
    data: {
      object: {
        id: id("live"),
        livemode: true,
        payment_status: "paid",
        mode: "subscription",
        subscription: "sub_capshock_fixture",
        customer: "cus_capshock_fixture",
        customer_details: { email: "reader@example.org" },
        metadata: { app: "capshock-live", plan: "monthly" },
        amount_total: 700,
        currency: "gbp",
        ...override,
      },
    },
  };
}

function deliver(event, env) {
  const body = JSON.stringify(event);
  return post("/api/stripe/webhook", body, env, { "Stripe-Signature": signature(body, env.STRIPE_WEBHOOK_SECRET) });
}

const status = (env, query = "", headers = {}) => get("/api/pro/status" + query, env, { headers });
const redeem = (env, sessionId = id("live")) => status(env, "?session_id=" + sessionId);

await test("Checkout uses the selected Stripe mode, fixed pricing and the return link", async (t) => {
  const live = liveKey();
  const sandbox = testKey();
  const env = {
    STRIPE_SECRET_KEY: live,
    STRIPE_TEST_SECRET_KEY: sandbox,
    STRIPE_WEBHOOK_SECRET: signingSecret(),
    ALERTS: database(t),
  };
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    const mode = init.headers.Authorization === "Bearer " + live ? "live" : "test";
    sent.push({ mode, body: init.body });
    return Response.json({
      id: id(mode),
      livemode: mode === "live",
      url: "https://checkout.stripe.com/c/pay/" + id(mode),
    });
  });
  for (const [mode, plan, amount, bindings] of [
    ["live", "monthly", "700", env],
    ["test", "yearly", "1900", { STRIPE_TEST_SECRET_KEY: sandbox }],
    ["test", "monthly", "700", { STRIPE_SECRET_KEY: sandbox }],
  ]) {
    const res = await post("/api/checkout", JSON.stringify({ plan }), bindings);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { url: "https://checkout.stripe.com/c/pay/" + id(mode) });
    const last = sent.at(-1);
    assert.equal(last.mode, mode);
    assert.equal(last.body.get("line_items[0][price_data][unit_amount]"), amount);
    assert.equal(last.body.get("metadata[app]"), "capshock-live");
    assert.equal(last.body.get("subscription_data[metadata][app]"), "capshock-live");
    assert.equal(last.body.get("metadata[plan]"), plan);
    assert.equal(last.body.get("success_url"), "https://capshock.live/?pro_session={CHECKOUT_SESSION_ID}");
    assert.equal(last.body.get("cancel_url"), "https://capshock.live/?checkout=cancelled");
  }
  assert.equal((await post("/api/checkout", '{"plan":"yearly"}', { STRIPE_SECRET_KEY: live })).status, 503);
  assert.equal((await post("/api/checkout", '{"plan":"yearly"}', { STRIPE_TEST_SECRET_KEY: live })).status, 503);
  assert.equal(sent.length, 3);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      id: id("live"),
      livemode: true,
      url: "https://checkout.stripe.com/c/pay/" + id("test"),
    }),
  );
  assert.equal((await post("/api/checkout", '{"plan":"monthly"}', env)).status, 502);
});

await test("Stripe signature covers the raw body with a five-minute window and 64 KiB body limit", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-28T17:45:00Z") });
  const env = { STRIPE_SECRET_KEY: liveKey(), STRIPE_WEBHOOK_SECRET: signingSecret() };
  const raw = JSON.stringify({ type: "checkout.session.expired", livemode: true, data: { object: {} } });
  const now = Math.floor(Date.now() / 1000);
  const send = (body, signed) => post("/api/stripe/webhook", body, env, { "Stripe-Signature": signed });
  const signed = signature(raw, env.STRIPE_WEBHOOK_SECRET);
  assert.equal((await post("/api/stripe/webhook", raw, env)).status, 400);
  assert.equal((await send(raw + " ", signed)).status, 400);
  assert.equal((await send(raw, signature(raw, signingSecret()))).status, 400);
  assert.equal((await send(raw, signature(raw, env.STRIPE_WEBHOOK_SECRET, now - 300))).status, 200);
  assert.equal((await send(raw, signature(raw, env.STRIPE_WEBHOOK_SECRET, now - 301))).status, 400);
  assert.equal((await send(raw, signature(raw, env.STRIPE_WEBHOOK_SECRET, now + 301))).status, 400);
  assert.equal((await send("x".repeat(65_537), signed)).status, 413);
  assert.equal((await send(raw, signed + ",v1=" + "0".repeat(64))).status, 200);
  const padded = raw.padEnd(65_536, " ");
  assert.equal((await send(padded, signature(padded, env.STRIPE_WEBHOOK_SECRET))).status, 200);
});

await test("Only a confirmed paid CapShock session unlocks Pro and replay keeps its token", async (t) => {
  const env = { STRIPE_SECRET_KEY: liveKey(), STRIPE_WEBHOOK_SECRET: signingSecret(), ALERTS: database(t) };
  assert.deepEqual(await (await redeem(env)).json(), { active: false });
  assert.equal((await get("/api/pro/export.json", env)).status, 403);
  assert.equal((await post("/api/pro/alert", '{"below":4.5}', env)).status, 403);
  assert.equal((await deliver(checkoutEvent({ payment_status: "unpaid" }), env)).status, 200);
  assert.equal((await deliver(checkoutEvent({ metadata: {} }), env)).status, 200);
  assert.equal((await deliver(checkoutEvent({ amount_total: 1 }), env)).status, 400);
  assert.deepEqual(await (await redeem(env)).json(), { active: false });

  const paid = checkoutEvent({}, "checkout.session.async_payment_succeeded");
  assert.deepEqual(await (await deliver(paid, env)).json(), { received: true });
  const unlocked = await redeem(env);
  assert.deepEqual(await unlocked.json(), { active: true, plan: "monthly", email: "reader@example.org" });
  assert.equal(unlocked.headers.get("cache-control"), "no-store");
  const cookieHeader = unlocked.headers.get("set-cookie");
  assert.match(cookieHeader, /^capshock_pro=[a-f0-9]{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure$/);
  const [cookie] = cookieHeader.split(";");
  assert.equal((await deliver(checkoutEvent(), env)).status, 200);
  assert.equal((await redeem(env)).headers.get("set-cookie"), cookieHeader);
  assert.equal((await (await status(env, "", { Cookie: cookie })).json()).active, true);
  const token = cookie.slice("capshock_pro=".length);
  assert.equal((await (await status(env, "?token=" + token)).json()).active, true);
  const headers = { Cookie: cookie };
  assert.deepEqual(await (await status(env, "?session_id=" + id("test"), headers)).json(), { active: false });
  assert.deepEqual(await (await post("/api/pro/alert", '{"below":4.5}', env, headers)).json(), { below: 4.5 });
  const json = await get("/api/pro/export.json", env, { headers });
  assert.equal(json.status, 200);
  assert.deepEqual(await json.json(), []);
  env.ALERTS.prepare(
    `WITH RECURSIVE slots(n) AS (VALUES (0) UNION ALL SELECT n + 1 FROM slots WHERE n < 1000)
      INSERT INTO settlement_periods (start_time, settlement_date, settlement_period, price_gbp_mwh, source, updated_at)
      SELECT strftime('%Y-%m-%dT%H:%M:%SZ', '2026-12-01', '+' || (n * 30) || ' minutes'),
        date('2026-12-01', '+' || (n * 30) || ' minutes'), n % 48 + 1, n, 'Elexon BMRS', CURRENT_TIMESTAMP
      FROM slots`,
  ).run();
  const full = await get("/api/pro/export.json", env, { headers });
  assert.equal(full.status, 200);
  const periods = await full.json();
  const expectedPrices = Array.from({ length: 1001 }, (_, i) => i);
  assert.deepEqual(
    periods.map((period) => period.price_gbp_mwh),
    expectedPrices,
  );
  const csv = await get("/api/pro/export.csv", env, { headers });
  assert.equal(csv.status, 200);
  const [header, ...lines] = (await csv.text()).trimEnd().split("\r\n");
  assert.match(header, /^start_time,settlement_date,settlement_period,/);
  assert.deepEqual(
    lines.map((line) => Number(line.split(",")[3])),
    expectedPrices,
  );

  const cancelled = {
    type: "customer.subscription.deleted",
    livemode: true,
    data: { object: { id: paid.data.object.subscription, metadata: { app: "capshock-live" } } },
  };
  const sandbox = { ...env, STRIPE_SECRET_KEY: testKey() };
  assert.equal((await deliver({ ...cancelled, livemode: false }, sandbox)).status, 200);
  assert.equal((await (await status(env, "", { Cookie: cookie })).json()).active, true);
  assert.equal(
    (await deliver({ ...cancelled, data: { object: { id: paid.data.object.subscription } } }, env)).status,
    200,
  );
  assert.equal((await (await status(env, "", { Cookie: cookie })).json()).active, true);
  assert.equal((await deliver(cancelled, env)).status, 200);
  assert.equal((await deliver(paid, env)).status, 200);
  assert.deepEqual(await (await status(env, "", { Cookie: cookie })).json(), { active: false });
  assert.equal((await get("/api/pro/export.json", env, { headers })).status, 403);
  assert.equal((await post("/api/pro/alert", '{"below":4.5}', env, headers)).status, 403);

  const later = checkoutEvent({ id: id("live") + "later", subscription: "sub_out_of_order" });
  const deletedFirst = {
    ...cancelled,
    data: { object: { id: later.data.object.subscription, metadata: { app: "capshock-live" } } },
  };
  assert.equal((await deliver(deletedFirst, env)).status, 200);
  assert.equal((await deliver(later, env)).status, 200);
  assert.deepEqual(await (await redeem(env, later.data.object.id)).json(), { active: false });
});

await test("Test entitlements and test-mode copy stay out of live mode", async (t) => {
  setup(t);
  const env = { STRIPE_TEST_SECRET_KEY: testKey(), STRIPE_WEBHOOK_SECRET: signingSecret(), ALERTS: database(t) };
  const testEvent = checkoutEvent({ id: id("test"), livemode: false });
  testEvent.livemode = false;
  assert.equal((await deliver(testEvent, env)).status, 200);
  assert.equal((await (await redeem(env, id("test"))).json()).active, true);
  const live = { ...env, STRIPE_SECRET_KEY: liveKey() };
  assert.equal((await deliver(testEvent, live)).status, 400);
  assert.deepEqual(await (await redeem(live, id("test"))).json(), { active: false });
  assert.match(await (await get("/", env)).text(), /Test checkout only/);
  assert.doesNotMatch(await (await get("/", live)).text(), /Test checkout only/);
});
