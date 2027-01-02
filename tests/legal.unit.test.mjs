import assert from "node:assert/strict";
import test from "node:test";
import { database } from "./database.mjs";
import { get, setup } from "./feeds.mjs";

const origin = "https://capshock-live.matthewjohnston89.workers.dev";
const testKey = () => "sk_test_" + crypto.randomUUID();
const read = async (path) => (await get(path)).text();
const text = (html) =>
  html
    .split("<main")[1]
    .split("</main>")[0]
    .replace(/<\/?(?:a|mark|strong|time)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#39;", "'")
    .replace(/\s+/g, " ");

await test("legal pages carry their own metadata and make no dataset claim, without calling a feed", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  for (const [path, title] of [
    ["/privacy", "Privacy notice, CapShock Live"],
    ["/terms", "Terms of service, CapShock Live"],
  ]) {
    const response = await get(path + "?ref=link");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    const head = (await response.text()).split("</head>")[0];
    assert.ok(head.includes("<title>" + title + "</title>"), path);
    assert.match(head, /<meta name="description" content="[^"]{50,160}"/);
    assert.equal(head.match(/rel="canonical"/g).length, 1);
    assert.ok(head.includes('rel="canonical" href="' + origin + path + '"'));
    assert.ok(head.includes('property="og:url" content="' + origin + path + '"'));
    const graph = JSON.parse(head.match(/ld\+json">(.+?)<\/script>/s)[1])["@graph"];
    assert.ok(graph.some((node) => node["@type"] === "WebPage" && !("mainEntity" in node)));
    assert.ok(!graph.some((node) => node["@type"] === "Dataset"));
  }
  assert.equal(calls.mock.callCount(), 0);
});

await test("privacy notice covers the controller, data, processors, retention, rights and the ICO", async () => {
  const html = await read("/privacy");
  const notice = text(html);
  for (const required of [
    "[PLACEHOLDER: Legal Name]",
    "[PLACEHOLDER: Registered/Business Address]",
    "[PLACEHOLDER: Contact Email]",
    "data controller",
    "capshock_pro",
    "Stripe",
    "Cloudflare",
    "D1",
    "Consent",
    "Contract",
    "Legitimate interests",
    "Information Commissioner's Office",
  ])
    assert.ok(notice.includes(required), required);
  for (const right of ["copy", "correct", "delete", "limit", "move", "object", "withdraw"])
    assert.match(notice.split("Your rights")[1], new RegExp(right, "i"));
  assert.ok(html.includes('href="https://ico.org.uk/make-a-complaint/"'));
});

await test("terms cover the operator, advice, cancellation, refunds and the 14-day right", async () => {
  const terms = text(await read("/terms"));
  for (const required of [
    "[PLACEHOLDER: Legal Name]",
    "[PLACEHOLDER: Registered/Business Address]",
    "[PLACEHOLDER: Contact Email]",
    "governed by the law of [PLACEHOLDER: Governing Law Jurisdiction (e.g. England and Wales)]",
    "Scotland or Northern Ireland",
    "Elexon BMRS",
    "NESO",
    "Ofgem",
    "not financial advice",
    "14-day",
    "full refund",
    "Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013",
    "Digital Markets, Competition and Consumers Act 2024",
  ])
    assert.ok(terms.includes(required), required);
  const cancelling = terms.split("How to cancel")[1].split("Your 14-day right")[0];
  assert.match(cancelling, /include the email address you used at checkout/);
  assert.doesNotMatch(terms, /support@|from the address you used/);
});

await test("terms quote each plan exactly as checkout sends it to Stripe", async (t) => {
  const terms = text(await read("/terms"));
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    sent.push(Object.fromEntries(init.body));
    return new Response(null, { status: 503 });
  });
  for (const plan of ["monthly", "yearly"])
    await get(
      "/api/checkout",
      { STRIPE_TEST_SECRET_KEY: testKey() },
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan }) },
    );
  assert.equal(sent.length, 2);
  for (const fields of sent) {
    const field = (name) => fields["line_items[0][price_data]" + name];
    const quote = "£" + Number(field("[unit_amount]")) / 100 + "/" + field("[recurring][interval]");
    assert.ok(terms.includes(field("[product_data][name]") + ", " + quote), quote);
  }
});

await test("the published cookie lifetime matches the cookie that unlocks Pro", async (t) => {
  const ALERTS = database(t);
  const session = "cs_test_" + crypto.randomUUID().replaceAll("-", "");
  ALERTS.prepare("INSERT INTO pro_entitlements(stripe_session_id,plan,access_token) VALUES (?,'yearly',?)")
    .bind(session, "a".repeat(64))
    .run();
  const response = await get("/api/pro/status?session_id=" + session, { ALERTS, STRIPE_TEST_SECRET_KEY: testKey() });
  const [, name, seconds] = response.headers.get("set-cookie").match(/^(\w+)=.*Max-Age=(\d+)/);
  for (const path of ["/privacy", "/terms"]) {
    const page = text(await read(path));
    assert.ok(page.includes(name), path);
    assert.equal(Number(page.match(/unlocked[^.]* for (\d+) days/)?.[1]), seconds / 86400, path);
  }
});

await test("every page except the embed links to both legal pages, and variants redirect to them", async (t) => {
  setup(t);
  for (const path of ["/", "/region/london", "/privacy", "/terms", "/missing"]) {
    const footer = (await read(path)).split("<footer")[1];
    for (const link of ["/privacy", "/terms"]) assert.ok(footer.includes('href="' + link + '"'), path + " " + link);
  }
  assert.doesNotMatch(await read("/embed"), /href="\/(?:privacy|terms)"/);
  for (const [variant, path] of [
    ["/Privacy/", "/privacy"],
    ["/terms/", "/terms"],
  ]) {
    const response = await get(variant);
    assert.equal(response.status, 301);
    assert.equal(new URL(response.headers.get("location")).pathname, path);
  }
});
