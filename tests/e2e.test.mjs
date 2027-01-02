import { readFile } from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { get, mid, setup } from "./feeds.mjs";
function post(path, body, env) {
  return get("/api/" + path, env, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
await test("health does not depend on feeds", async () => {
  const r = await get("/health");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).service, "capshock-live");
});
await test("instrument, chromeless embed and share card credit the sources", async (t) => {
  setup(t);
  for (const path of ["/", "/embed", "/api/card.svg"]) {
    const r = await get(path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), path.endsWith("svg") ? /image\/svg\+xml/ : /text\/html/);
    const body = await r.text();
    for (const credit of [
      "Contains BMRS data © Elexon Limited copyright and database right 2026.",
      "Carbon Intensity data by NESO (CC BY 4.0).",
      "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
    ]) {
      assert.ok(body.includes(credit), credit);
    }
    assert.doesNotMatch(body.replaceAll("capshock-live.matthewjohnston89.workers.dev", "preview"), /matt|johnston/i);
    assert.match(body, /7\.23/);
    assert.doesNotMatch(body, /% (below|above) the cap|£\/hr|flagged acceptances/);
    if (path === "/") {
      assert.match(body, /Wholesale is not the household rate: the cap also covers networks and other costs\./);
      assert.doesNotMatch(body, /raises the typical gas and electricity bill by 26%/);
      assert.match(body, /31.65p–34.44p<small>\/kWh/);
      assert.match(body, /42.88p–67.59p<small>\/day/);
      assert.match(body, /id="status"[^>]*><strong>Live<\/strong>.*Elexon, <time[^>]*>17:00–17:30 UTC/);
      assert.match(body, /17:00–17:30 UTC/);
      assert.match(body, /class="band">Low</);
      assert.match(body, /includes network and other costs/);
      assert.doesNotMatch(body.split("<dialog")[0], /T_FOYE|#123/);
    }
    if (path === "/embed")
      assert.doesNotMatch(
        body.slice(body.indexOf("<body")),
        /CapShock|Get alerts|Join alert waitlist|<header|checkout/i,
      );
    if (path.endsWith("svg")) {
      const cardText = body
        .replaceAll(/<[^>]+>/g, " ")
        .replaceAll(/\s+/g, " ")
        .trim();
      assert.match(body, /width="1200" height="675"/);
      assert.match(body, /CapShock Live/);
      assert.match(body, /78% below/);
      assert.match(body, /Wholesale is not the household rate: the cap also covers networks and other costs\./);
      assert.doesNotMatch(body, /workers\.dev|matthewjohnston89|matt|johnston|capshock\.live/i);
      assert.doesNotMatch(cardText, /https?:\/\/|\b[a-z0-9-]+\.[a-z]{2,}\b/i);
    }
  }
  const phone = await get("/api/card.svg?layout=phone");
  assert.equal(phone.status, 200);
  assert.match(phone.headers.get("content-type"), /image\/svg\+xml/);
  const phoneSvg = await phone.text();
  const phoneText = phoneSvg
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  assert.match(phoneSvg, /width="540" height="780"/);
  assert.ok(phoneText.includes("CapShock Live"));
  assert.match(phoneText, /78% below/);
  assert.match(phoneText, /Wholesale is not the household rate: the cap also covers networks and other costs\./);
  for (const credit of [
    "Contains BMRS data © Elexon Limited copyright and database right 2026.",
    "Carbon Intensity data by NESO (CC BY 4.0).",
    "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
  ]) {
    assert.ok(phoneText.includes(credit), credit);
  }
  assert.doesNotMatch(phoneSvg, /workers\.dev|matthewjohnston89|matt|johnston|capshock\.live/i);
  assert.doesNotMatch(phoneText, /https?:\/\/|\b[a-z0-9-]+\.[a-z]{2,}\b/i);
  assert.equal((await get("/api/card.svg?layout=poster")).status, 400);
});
await test("settlement prices, positive supply and distinct constraint acceptances", async (t) => {
  setup(t);
  for (const path of ["/api/snapshot", "/api/export.json"]) {
    const data = await (await get(path)).json();
    assert.equal(data.price, 7.228);
    assert.equal(data.cap, 32.69);
    assert.equal(data.prices.length, 1);
    assert.equal(data.fuel.mix[0].percent, 40);
    assert.equal(data.constraints.length, 1);
    assert.equal(data.carbon.actual, 81);
  }
  const csv = await get("/api/export.csv");
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  assert.match(await csv.text(), /2026-12-28T17:00:00Z,35,72.28,7.228/);
});
await test("negative wholesale is distinct from absent data", async (t) => {
  setup(t, { MID: [{ ...mid, price: -2.5 }], FUELINST: [], BOALF: null });
  assert.match(await (await get("/")).text(), /<strong>Negative wholesale price<\/strong>/);
  const data = await (await get("/api/snapshot")).json();
  assert.equal(data.price, -0.25);
  assert.equal(data.fuel, null);
  assert.equal(data.constraints, null);
});
await test("old readings and failed feeds never turn into current zeroes", async (t) => {
  setup(t, { intensity: { data: [] }, BOALF: [] });
  t.mock.timers.tick(3600000);
  const data = await (await get("/api/snapshot")).json();
  assert.equal(data.price, null);
  assert.equal(data.fuel, null);
  assert.equal(data.carbon, null);
  assert.deepEqual(data.constraints, []);
});
await test("regional validation, GB coverage and zero intensity forecast", async (t) => {
  setup(t);
  const region = await (await get("/api/regional?postcode=eh1")).json();
  assert.equal(region.name, "South Scotland");
  assert.equal(region.forecast, 0);
  assert.equal((await get("/api/regional?postcode=BT1")).status, 404);
  for (const [code, id] of [
    ["EH1 2AB", 18],
    ["eh11yz", 18],
    ["SW1A 1AA", 12],
    ["sw1a1aa", 12],
    ["M11AE", 16],
  ]) {
    const response = await get("/api/regional?postcode=" + encodeURIComponent(code));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).cap.dnoId, id);
  }
  const ni = await get("/api/regional?postcode=BT1%205GS");
  assert.equal(ni.status, 404);
  assert.match((await ni.json()).error, /Northern Ireland/);
  for (const code of ["", "ZZZZ99", "90210", "<i>EH1</i>", "EH1 22AB", "SW1A 1AA junk"])
    assert.equal((await get("/api/regional?postcode=" + encodeURIComponent(code))).status, 400);
});
await test("validate writes and fail closed without test checkout or storage", async () => {
  assert.equal((await post("checkout", { plan: "free" })).status, 400);
  for (const plan of ["monthly", "yearly"]) {
    const response = await post("checkout", { plan });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /test/i);
  }
  for (const email of [
    "invalid",
    "a".repeat(190) + "@example.com",
    "x".repeat(65) + "@example.org",
    "x".repeat(64) + "@" + ("b".repeat(62) + ".").repeat(3) + "c",
  ]) {
    assert.equal((await post("alerts", { email })).status, 400);
  }
  assert.equal((await post("alerts", { email: "a".repeat(64) + "@example.org" })).status, 503);
  assert.equal((await post("alerts", { email: "reader@example.org" })).status, 503);
  assert.equal((await get("/api/checkout")).status, 405);
});
await test("every traded £/MWh quote converts to tenths in p/kWh, including zero", async (t) => {
  const quote = { ...mid };
  setup(t, { MID: [quote] });
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: -50000, max: 500000 }), async (pennies) => {
      quote.price = pennies / 100;
      const data = await (await get("/api/snapshot")).json();
      assert.equal(data.price, pennies / 1000);
    }),
    { examples: [[0], [-100], [32690]], seed: 20270101 },
  );
});
await test("freshness cutoff is exclusive and a failed feed cannot suppress the rest", async (t) => {
  setup(t, { FUELINST: null });
  t.mock.timers.tick(45 * 60000 - 1);
  assert.equal((await (await get("/api/snapshot")).json()).price, 7.228);
  t.mock.timers.tick(1);
  assert.equal((await (await get("/api/snapshot")).json()).price, null);
});
await test("a new UTC day keeps the last quote out of today's curve until the first settlement", async (t) => {
  setup(t, { MID: [{ ...mid, startTime: "2026-12-28T23:30:00Z", settlementPeriod: 48 }] });
  t.mock.timers.tick((6 * 60 + 15) * 60000);
  const result = await (await get("/api/snapshot")).json();
  assert.equal(result.price, 7.228);
  assert.deepEqual(result.prices, []);
  assert.match(await (await get("/")).text(), /Yesterday 23:30 UTC/);
});
await test("invalid or cross-origin writes cannot start checkout or create signups", async () => {
  for (const path of ["/api/alerts", "/api/checkout"]) {
    const invalid = await get(path, {}, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    assert.equal(invalid.status, 400);
    const oversized = await get(
      path,
      {},
      { method: "POST", headers: { "content-type": "application/json" }, body: " ".repeat(2049) },
    );
    assert.equal(oversized.status, 413);
    const cross = await get(
      path,
      {},
      { method: "POST", headers: { origin: "https://example.org", "content-type": "application/json" }, body: "{}" },
    );
    assert.equal(cross.status, 403);
  }
});
await test("Stripe subscription requests use fixed GBP amounts and never expose upstream errors", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push([url, init.method, Object.fromEntries(init.body)]);
    return Response.json({ error: "internal details" }, { status: 400 });
  });
  for (const [plan, interval, amount] of [
    ["monthly", "month", "700"],
    ["yearly", "year", "1900"],
  ]) {
    const result = await post(
      "checkout",
      { plan, amount: 1 },
      { STRIPE_TEST_SECRET_KEY: "sk_test_" + crypto.randomUUID() },
    );
    assert.equal(result.status, 502);
    assert.doesNotMatch(await result.text(), /internal details/);
    const [url, method, fields] = sent.at(-1);
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
    assert.equal(method, "POST");
    assert.equal(fields.mode, "subscription");
    assert.equal(fields["line_items[0][price_data][unit_amount]"], amount);
    assert.equal(fields["line_items[0][price_data][currency]"], "gbp");
    assert.equal(fields["line_items[0][price_data][recurring][interval]"], interval);
  }
});

await test("social preview tags and 1200x630 PNG card on / and /embed", async (t) => {
  setup(t);
  const origin = "https://capshock-live.matthewjohnston89.workers.dev";
  const required = [
    'rel="icon" href="/favicon.ico"',
    'property="og:title"',
    'property="og:description"',
    'property="og:type" content="website"',
    `property="og:url" content="${origin}/"`,
    `property="og:image" content="${origin}/og.png"`,
    'property="og:image:width" content="1200"',
    'property="og:image:height" content="630"',
    'name="twitter:card" content="summary_large_image"',
    'name="twitter:title"',
    'name="twitter:description"',
    `name="twitter:image" content="${origin}/og.png"`,
  ];
  for (const path of ["/", "/embed"]) {
    const html = await (await get(path)).text();
    const head = html.slice(0, html.indexOf("</head>"));
    for (const tag of required) assert.ok(head.includes(tag), `${path} missing ${tag}`);
  }
  const png = await get("/og.png");
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.match(png.headers.get("cache-control"), /max-age=/);
  const bytes = new Uint8Array(await png.arrayBuffer());
  assert.ok(Buffer.from(bytes).equals(await readFile(new URL("../src/og.png", import.meta.url))));
  // Cloudflare serves a matching public asset ahead of the Worker.
  await assert.rejects(readFile(new URL("../public/og.png", import.meta.url)), { code: "ENOENT" });
  assert.ok(bytes.length > 1000);
  assert.deepEqual(bytes.slice(0, 8), Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(16), 1200);
  assert.equal(view.getUint32(20), 630);
  const head = await get("/og.png", {}, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "image/png");
});

await test("price traces keep isolated settlements visible without joining gaps", async (t) => {
  setup(t, {
    MID: [{ ...mid, startTime: "2026-12-28T14:00:00Z" }, { ...mid, startTime: "2026-12-28T14:30:00Z" }, mid],
  });
  for (const path of ["/", "/embed", "/api/card.svg"]) {
    const text = await (await get(path)).text();
    assert.doesNotMatch(text, /linearGradient|<circle|·|1 JAN 2027 OFGEM CAP/);
    assert.match(text, /1 Jan 2027 Ofgem cap/);
    assert.match(text, /Elexon BMRS/);
    assert.match(text, /NESO Carbon Intensity/);
    assert.equal(text.match(/<rect class="sample"/g)?.length, 3);
    const line = text.match(/<path class="trace" d="([^"]+)"/)?.[1];
    assert.match(line, /^M600 [\d.]+L615 [\d.]+M690 [\d.]+$/);
  }
});

await test("browser icon has readable 16 and 32 pixel entries", async () => {
  const ico = await readFile(new URL("../public/favicon.ico", import.meta.url));
  assert.equal(ico.readUInt32LE(0), 65536);
  const sizes = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + i * 16;
    assert.equal(ico[entry], ico[entry + 1]);
    const bytes = ico.readUInt32LE(entry + 8);
    assert.ok(bytes > 0 && ico.readUInt32LE(entry + 12) + bytes <= ico.length);
    sizes.push(ico[entry]);
  }
  assert.ok(sizes.includes(16) && sizes.includes(32));
});

await test("the last 24 hours cross midnight on the share card as well as the dashboard", async (t) => {
  setup(t, { MID: ["23:00", "23:30"].map((at) => ({ ...mid, startTime: "2026-12-28T" + at + ":00Z" })) });
  t.mock.timers.setTime(Date.parse("2026-12-29T00:04:00Z"));
  const svg = await (await get("/api/card.svg")).text();
  const csv = await (await get("/api/export.csv")).text();
  assert.match(csv, /MID,2026-12-28T23:30:00Z/);
  assert.match(svg, /Yesterday 23:30–00:00 UTC/);
  assert.match(svg, /28 Dec 00:30/);
  assert.match(svg, /29 Dec 00:30/);
  assert.match(svg, /class="trace" d="M675 [\d.]+L690 [\d.]+"/);
});

await test("the Q1 comparison expires at UK midnight even when the latest price is from March", async (t) => {
  setup(t, { MID: [{ ...mid, startTime: "2027-03-31T22:30:00Z" }] });
  t.mock.timers.setTime(Date.parse("2027-03-31T22:59:59Z"));
  assert.match(await (await get("/")).text(), /78% below/);
  t.mock.timers.tick(1000);
  const snapshot = await (await get("/api/snapshot")).json();
  assert.equal(snapshot.deltaPercent, null);
  assert.equal(snapshot.price, 7.228);
  for (const path of [
    "/",
    "/embed",
    "/api/card.svg",
    "/region/london",
    "/ofgem-price-cap-q1-2027",
    "/uk-wholesale-electricity-price-today",
  ]) {
    const text = await (await get(path)).text();
    assert.match(text, /cap ended on 31 March 2027/, path);
    assert.doesNotMatch(
      text,
      /% below|1 Jan 2027 Ofgem cap|Your January rates|below the January electricity rate/,
      path,
    );
    assert.match(text, /7\.23/, path);
  }
});
