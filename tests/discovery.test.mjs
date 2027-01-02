import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { get, mid, setup } from "./feeds.mjs";
import { database } from "./database.mjs";

const origin = "https://capshock-live.matthewjohnston89.workers.dev";
const cap = "/ofgem-price-cap-q1-2027";
const market = "/uk-wholesale-electricity-price-today";
const wind = "/gb-wind-curtailment-live";
const regions = [
  "eastern-england",
  "east-midlands",
  "london",
  "merseyside-and-north-wales",
  "west-midlands",
  "north-east-england",
  "north-west-england",
  "north-scotland",
  "south-scotland",
  "south-east-england",
  "southern-england",
  "south-wales",
  "south-west-england",
  "yorkshire",
].map((name) => "/region/" + name);
const paths = ["/", cap, market, wind, ...regions];
const mainText = (html) => html.split("<main>")[1].replace(/<[^>]+>/g, "");

function graph(html) {
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
  return Object.fromEntries(ld["@graph"].map((node) => [node["@type"], node]));
}

await test("the published iframe and its structured data identify the canonical dashboard without scripts", async (t) => {
  setup(t);
  const home = await (await get("/?range=7d&postcode=EH1")).text();
  const snippet = home.match(/<textarea[^>]*>(.*?)<\/textarea>/s)[1];
  assert.ok(snippet.includes('src="' + origin + '/embed?range=7d"'));
  const embed = await (await get("/embed?range=7d")).text();
  const frame = graph(embed);
  const dashboard = graph(home);
  for (const type of ["WebPage", "Dataset"]) {
    assert.equal(frame[type].name, dashboard[type].name);
    assert.equal(frame[type]["@id"], dashboard[type]["@id"]);
    assert.equal(frame[type].dateModified, dashboard[type].dateModified);
  }
});

await test("missing articles and regions serve a noindex HTML 404 with recovery links", async (t) => {
  setup(t);
  for (const path of ["/missing-story", "/region/unknown"]) {
    const response = await get(path, {}, { headers: { Accept: "text/html" } });
    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    const html = await response.text();
    assert.match(html, /name="robots" content="noindex"/);
    assert.match(html, /<main>.*href="\/">live dashboard<\/a>/s);
    for (const region of regions) assert.ok(html.includes('href="' + region + '"'));
  }
});

await test("each region and live topic shares its own PNG and matching description", async (t) => {
  setup(t);
  const contents = new Set();
  for (const path of [cap, market, wind, ...regions]) {
    const html = await (await get(path)).text();
    const image = html.match(/property="og:image" content="([^"]+)"/)[1];
    const alt = html.match(/property="og:image:alt" content="([^"]+)"/)[1];
    const file = path === cap ? "/og.png" : "/og" + path + ".png";
    assert.equal(image, origin + file);
    assert.ok(html.includes('name="twitter:image" content="' + image + '"'));
    assert.ok(html.includes('name="twitter:image:alt" content="' + alt + '"'));
    if (regions.includes(path)) {
      const name = html.match(/<h1>(.+?) energy price cap/)[1];
      assert.ok(alt.includes(name), path);
      const lead = mainText(html).split(/\.\s/)[0];
      for (const reading of lead.match(/\d+\.\d+ p\/(?:day|kWh)/g)) assert.ok(alt.includes(reading), path);
    } else if (path === wind) assert.match(alt, /wind curtailment/i);
    else if (path === market) assert.match(alt, /wholesale electricity/i);
    else assert.match(alt, /GB average/);
    const png = path === cap ? Buffer.from(await (await get(file)).arrayBuffer()) : await readFile("public" + file);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    contents.add(png.toString("base64"));
  }
  assert.equal(contents.size, regions.length + 3);
});

await test("each public page has a unique canonical, social cards, connected structured data and sibling links", async (t) => {
  setup(t);
  const titles = new Set();
  for (const path of paths) {
    const response = await get(path + "?ref=link");
    assert.equal(response.status, 200, path);
    const html = await response.text();
    const head = html.split("</head>")[0];
    const url = origin + path;
    titles.add(head.match(/<title>([^<]+)<\/title>/)[1]);
    assert.ok(head.includes('rel="canonical" href="' + url + '"'));
    assert.match(head, /name="description" content="[^"]+"/);
    for (const tag of [
      "og:title",
      "og:description",
      "og:image",
      "twitter:card",
      "twitter:title",
      "twitter:description",
      "twitter:image",
    ])
      assert.ok(head.includes('"' + tag + '" content="'), path + " " + tag);
    assert.ok(head.includes('property="og:url" content="' + url + '"'));
    assert.doesNotMatch(head, /FAQPage|ref=link/);
    const nodes = graph(head);
    for (const type of ["Organization", "WebSite", "WebPage", "Dataset"]) assert.ok(nodes[type], type);
    assert.equal(nodes.WebPage.url, url);
    assert.equal(nodes.WebPage.mainEntity["@id"], nodes.Dataset["@id"]);
    const expected =
      path === "/" || path === wind
        ? "2026-12-28T17:45:00Z"
        : path === market
          ? "2026-12-28T17:40:00Z"
          : path === "/region/south-scotland"
            ? "2026-12-28T17:00:00Z"
            : "2026-12-28T00:00:00Z";
    assert.equal(nodes.Dataset.dateModified, expected, path);
    assert.equal(nodes.WebPage.dateModified, nodes.Dataset.dateModified, path);
    if (path === "/" || regions.includes(path)) {
      assert.equal(nodes.Dataset.temporalCoverage, "2026-10-01/2027-03-31");
      for (const [source, terms] of [
        ["Ofgem", "open-government-licence"],
        ["Elexon", "licence-bmrs-data"],
        ["NESO", "creativecommons.org/licenses/by/4.0"],
      ]) {
        const dataset = nodes.Dataset.isBasedOn.find((entry) => entry.name.startsWith(source));
        assert.ok(dataset.url.startsWith("https://"));
        assert.ok(dataset.license.includes(terms));
        assert.ok(nodes.Dataset.license.includes(dataset.license));
      }
    }
    const body = html.split("</head>")[1];
    for (const other of paths)
      if (other !== path) assert.ok(body.includes('href="' + other + '"'), path + " missing " + other);
    if (path !== "/") {
      assert.doesNotMatch(body, /<script/);
      assert.match(body, /<h[23]>[^<]+\?<\/h[23]>/);
      assert.deepEqual(
        nodes.BreadcrumbList.itemListElement.map((item) => item.item),
        [origin + "/", ...(regions.includes(path) ? [origin + cap] : []), url],
      );
    }
    if (regions.includes(path)) {
      assert.match(body, /<h1>[^<]+January 2027<\/h1>/);
      assert.match(body, /(?:highest|lowest|smallest|largest)[^<]*among the 14 GB regions/);
      assert.match(body, /17:00–17:30 UTC/);
      assert.match(body, /7\.23/);
      for (const text of [
        "0% VAT",
        "5% VAT",
        "Oct–Dec 2026",
        "Ofgem Energy Price Cap Q1 2027",
        "Elexon BMRS",
        "NESO Carbon Intensity",
      ])
        assert.ok(body.includes(text), text);
      for (const measurement of nodes.Dataset.variableMeasured)
        assert.ok(body.includes(measurement.value.toLocaleString("en-GB")), measurement.name);
    }
  }
  assert.equal(titles.size, paths.length);
  const london = await (await get("/region/london")).text();
  for (const text of ["33.08", "42.88", "11.14", "30.19", "£2,152", "£446", "£1,706", "UK Power Networks"])
    assert.ok(london.split("<main")[1].includes(text), text);
});

await test("a zero Scottish forecast explains the reported sources even when wind supplies only part of the mix", async (t) => {
  const area = {
    regionid: 1,
    shortname: "North Scotland",
    dnoregion: "Scottish Hydro Electric Power Distribution",
    intensity: { forecast: 0 },
    generationmix: [
      { fuel: "wind", perc: 88 },
      { fuel: "nuclear", perc: 12 },
    ],
  };
  setup(t, { regional: { data: [{ from: mid.startTime, regions: [area] }] } });
  const html = await (await get("/region/north-scotland")).text();
  assert.match(html, /smallest increase among the 14 GB regions/);
  assert.match(html, /0 gCO₂\/kWh.*88% wind and 12% nuclear.*no direct CO₂ emissions/);
});

await test("crawl files agree with the public directory", async (t) => {
  setup(t);
  const robots = await (await get("/robots.txt")).text();
  for (const bot of [
    "*",
    "Googlebot",
    "Bingbot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "Claude-SearchBot",
    "Claude-User",
    "PerplexityBot",
    "GPTBot",
    "ClaudeBot",
    "Google-Extended",
  ])
    assert.ok(robots.includes("User-agent: " + bot + "\nAllow: /\n"), bot);
  assert.ok(robots.includes("Sitemap: " + origin + "/sitemap.xml"));
  const index = await (await get("/llms.txt")).text();
  for (const p of [...paths, "/api/snapshot", "/api/export.json", "/api/export.csv"])
    assert.ok(index.includes(origin + p), p);
  for (const source of ["Ofgem", "Elexon BMRS", "NESO"]) assert.ok(index.includes(source));
  const entries = await sitemapDates();
  assert.equal(entries.size, 18);
  assert.deepEqual(new Set(entries.keys()), new Set(paths.map((p) => origin + p)));
});

await test("pages, structured data and llms.txt omit the broken support address and show Feedback", async (t) => {
  setup(t);
  for (const path of ["/", "/embed", "/feedback", cap, market, wind, "/region/london", "/missing-story"]) {
    const response = await get(path);
    assert.equal(response.status, path === "/missing-story" ? 404 : 200, path);
    const html = await response.text();
    assert.doesNotMatch(html, /support@capshock\.live|mailto:[^"'\s]*capshock\.live/i, path);
    if (path !== "/missing-story") assert.equal(graph(html).Organization.email, undefined, path);
    if (path === "/") assert.match(html, /<footer[\s\S]*<a href="\/feedback">Feedback<\/a>[\s\S]*<\/footer>\s*<\/div>/);
    if (path === "/embed") assert.doesNotMatch(html, />Feedback<\/a>/);
    if (path === "/feedback") {
      assert.match(html, /<h1>Feedback<\/h1>/);
      assert.match(html, /<form method="post" action="\/feedback">/);
      assert.match(html, /id="feedback-message" name="message"/);
      assert.doesNotMatch(html, /Join (the )?alert waitlist|CapShock Pro|£7\/month|£19\/year/i);
    }
  }
  const llms = await (await get("/llms.txt")).text();
  assert.doesNotMatch(llms, /support@capshock\.live|mailto:[^"'\s]*capshock\.live/i);
  const db = database(t);
  const env = { ALERTS: db };
  const message = "Please add a CSV column for interconnection.";
  const posted = await get("/feedback", env, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ message }).toString(),
  });
  assert.equal(posted.status, 200);
  assert.match(await posted.text(), /Thanks\. Your feedback has been received\./);
  assert.equal(db.prepare("SELECT message FROM feedback_messages").first().message, message);
  const empty = await get("/feedback", env, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "message=",
  });
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /Enter a feedback message\./);
});

async function sitemapDates(env) {
  const r = await get("/sitemap.xml", env);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /xml/);
  const xml = await r.text();
  assert.match(xml, /www.sitemaps.org\/schemas\/sitemap\/0.9/);
  const rows = [...xml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)];
  assert.equal(rows.length, 18);
  return new Map(rows.map((row) => [row[1], row[2]]));
}

await test("sitemap and graph follow only the readings shown on each page", async (t) => {
  const from = "2026-12-28T17:30Z";
  const forecast = {
    regionid: 13,
    shortname: "London",
    dnoregion: "UKPN",
    intensity: { forecast: 51 },
    generationmix: [{ fuel: "gas", perc: 60 }],
  };
  const quote = { ...mid };
  const samples = ["WIND", "CCGT", "NUCLEAR"].map((fuelType) => ({
    fuelType,
    generation: 500,
    publishTime: "2026-12-28T17:40:00Z",
  }));
  setup(t, { FUELINST: samples, MID: [quote], regional: { data: [{ from, regions: [forecast] }] } });
  const db = database(t);
  const env = { ALERTS: db };
  const check = async (expected) => {
    const dates = await sitemapDates(env);
    for (const [path, stamp] of Object.entries(expected)) {
      const date = stamp.endsWith("Z") ? "2026-12-28T" + stamp : "2026-12-28T" + stamp + ":00Z";
      assert.equal(dates.get(origin + path), date, path);
      const nodes = graph(await (await get(path, env)).text());
      assert.equal(nodes.Dataset.dateModified, date, path);
      assert.equal(nodes.WebPage.dateModified, date, path);
    }
  };
  const london = "/region/london";
  const firstRecorded = "17:45:02.001Z";
  await check({
    [london]: "17:30",
    "/region/yorkshire": "00:00",
    [cap]: "00:00",
    [market]: "17:40",
    "/": "17:45",
    [wind]: "17:45",
  });
  db.prepare(
    "INSERT INTO settlement_periods(start_time,settlement_date,settlement_period,price_gbp_mwh,source,updated_at) VALUES ('2026-12-28T17:00:00Z','2026-12-28',35,82,'MID','2026-12-28T17:45:02.001Z')",
  ).run();
  t.mock.timers.tick(40000);
  await check({
    [london]: firstRecorded,
    "/region/yorkshire": firstRecorded,
    [cap]: firstRecorded,
    [market]: firstRecorded,
    "/": firstRecorded,
    [wind]: "17:45",
  });
  t.mock.timers.tick(20000);
  await check({
    [london]: firstRecorded,
    "/region/yorkshire": firstRecorded,
    [cap]: firstRecorded,
    [market]: firstRecorded,
    "/": "17:46",
    [wind]: "17:46",
  });
  quote.startTime = "2026-12-28T17:30:00Z";
  await check({ [cap]: "00:00", "/region/yorkshire": "00:00", [market]: "17:40" });
  for (const sample of samples) sample.publishTime = "2026-12-28T17:45:00Z";
  await check({ [cap]: "00:00", [market]: "17:45", [wind]: "17:46" });
});

await test("an unarchived quote does not take the snapshot clock as its recorded time", async (t) => {
  setup(t, { MID: [mid], FUELINST: null, intensity: null, regional: null, BOALF: null });
  const snapshot = await (await get("/api/snapshot")).json();
  assert.equal(snapshot.current.recordedAt, null);
  const first = await sitemapDates();
  assert.equal(first.get(origin + cap), "2026-12-28T00:00:00Z");
  t.mock.timers.tick(60000);
  assert.deepEqual(await sitemapDates(), first);
  for (const path of ["/", cap, market]) {
    const nodes = graph(await (await get(path)).text());
    assert.equal(nodes.Dataset.dateModified, first.get(origin + path), path);
  }
});

await test("a missing feed never makes unchanged data look new", async (t) => {
  setup(t, { MID: null, BOALF: null, intensity: null, FUELINST: null, regional: null });
  const first = await sitemapDates();
  t.mock.timers.tick(3600000);
  assert.deepEqual(await sitemapDates(), first);
  for (const path of ["/", market, cap, wind, "/region/london"]) {
    const { Dataset } = graph(await (await get(path)).text());
    assert.equal(Dataset.dateModified, first.get(origin + path));
    assert.ok(Date.parse(Dataset.dateModified) < Date.parse(mid.startTime));
  }
  const db = database(t);
  db.prepare(
    "INSERT INTO settlement_periods(start_time,settlement_date,settlement_period,price_gbp_mwh,source,updated_at) VALUES ('2026-12-28T17:00:00Z','2026-12-28',35,82,'MID','2026-12-28T17:45:02.001Z')",
  ).run();
  const dates = await sitemapDates({ ALERTS: db });
  assert.equal(dates.get(origin + "/"), "2026-12-28T17:45:02.001Z");
  assert.equal(graph(await (await get("/", { ALERTS: db })).text()).Dataset.dateModified, "2026-12-28T17:45:02.001Z");
  assert.equal(dates.get(origin + market), first.get(origin + market));
});

await test("sitemap lastmod and JSON-LD dateModified use the first recorded price time", async (t) => {
  setup(t, { MID: [mid], FUELINST: null, intensity: null, regional: null, BOALF: null });
  const db = database(t);
  db.prepare(
    `INSERT INTO settlement_periods
      (start_time, settlement_date, settlement_period, price_gbp_mwh, source, first_recorded_at, updated_at)
     VALUES ('2026-12-28T17:00:00Z', '2026-12-28', 35, 72.28, 'Elexon BMRS',
       '2026-12-28T17:12:34.567Z', '2026-12-28T17:20:00.000Z')`,
  ).run();
  const env = { ALERTS: db };
  const dates = await sitemapDates(env);
  const recorded = "2026-12-28T17:12:34.567Z";
  for (const path of ["/", cap, market, "/region/yorkshire"]) assert.equal(dates.get(origin + path), recorded, path);
  assert.notEqual(dates.get(origin + cap), mid.startTime);
  for (const path of ["/", cap, market]) {
    const nodes = graph(await (await get(path, env)).text());
    assert.equal(nodes.Dataset.dateModified, recorded, path);
    assert.equal(nodes.WebPage.dateModified, recorded, path);
  }
});

await test("a settlement row without a price does not supply a recorded time", async (t) => {
  setup(t, { MID: [mid], FUELINST: null, intensity: null, regional: null, BOALF: null });
  const db = database(t);
  db.prepare(
    `INSERT INTO settlement_periods
      (start_time, settlement_date, settlement_period, price_gbp_mwh, source, updated_at)
     VALUES ('2026-12-28T17:00:00Z', '2026-12-28', 35, NULL, 'Elexon BMRS', '2026-12-28T17:12:34.567Z')`,
  ).run();
  const env = { ALERTS: db };
  const dates = await sitemapDates(env);
  const recorded = "2026-12-28T00:00:00Z";
  for (const path of ["/", cap, market, "/region/yorkshire"]) assert.equal(dates.get(origin + path), recorded, path);
  assert.equal(graph(await (await get(cap, env)).text()).Dataset.dateModified, recorded);
  t.mock.timers.tick(60000);
  assert.deepEqual(await sitemapDates(env), dates);
});

await test("live hubs distinguish the retail bill, previous-day negative quotes and zero wind", async (t) => {
  setup(t, { MID: [{ ...mid, startTime: "2026-12-27T23:30:00Z", price: -25 }, mid], BOALF: [] });
  const prices = await (await get(market)).text();
  assert.match(prices, /1 negative half-hour/);
  assert.match(prices, /-2\.50/);
  assert.match(prices, /72\.28/);
  assert.match(prices, /Carbon intensity/);
  assert.match(prices, /class="band">Low/);
  const bill = await (await get(cap)).text();
  for (const value of ["£2,166", "£1,723", "26%", "£443", "32.69"]) assert.ok(bill.includes(value));
  assert.match(mainText(prices), /28 Dec 2026.*17:00–17:30 UTC.*GB wholesale electricity price was 7\.23 p\/kWh/);
  assert.match(mainText(bill), /1 January 2027.*typical.*gas and electricity bill.*£443.*26%.*£1,723.*£2,166/);
  const curtailment = mainText(await (await get(wind)).text());
  assert.match(curtailment, /No wind held back/);
  assert.match(curtailment, /28 Dec 2026.*17:15–17:45 UTC.*0 GW\./);
  assert.doesNotMatch(curtailment, /wind farm table/);
  const home = await (await get("/")).text();
  assert.match(home, /Typical gas and electricity bill/);
  assert.match(home, /Oct–Dec 2026/);
  assert.match(await (await get("/api/card.svg")).text(), /Wholesale only/);
});

await test("failed feeds leave prices and wind unavailable and keep regional rates readable", async (t) => {
  setup(t, { MID: null, BOALF: null, intensity: null, FUELINST: null });
  for (const path of [cap, market, wind, "/region/london"]) {
    const html = await (await get(path)).text();
    assert.match(html, /unavailable/i);
    assert.doesNotMatch(html, /NaN|Infinity|No wind held back|undefined|0\.00 p\/kWh/);
  }
});

await test("rollover hides only the publishing slot for the first minute, never a previous gap", async (t) => {
  setup(t, { MID: [] });
  const db = database(t);
  const start = Date.parse("2026-12-28T18:00:00Z");
  for (let i = 1; i < 48; i++) {
    const at = new Date(start - i * 1800000).toISOString().replace(".000Z", "Z");
    db.prepare(
      "INSERT INTO settlement_periods(start_time,settlement_date,settlement_period,source,updated_at,price_gbp_mwh) VALUES (?,?,1,'MID',?,12)",
    )
      .bind(at, at.slice(0, 10), at)
      .run();
  }
  const coverage = async () => (await (await get("/", { ALERTS: db })).text()).match(/id="coverage">([^<]*)</)[1];
  t.mock.timers.tick(15 * 60000 - 1);
  assert.equal(await coverage(), "47 of 48 prices");
  t.mock.timers.tick(1);
  assert.equal(await coverage(), "");
  t.mock.timers.tick(59999);
  assert.equal(await coverage(), "");
  db.prepare("UPDATE settlement_periods SET price_gbp_mwh=NULL WHERE start_time='2026-12-28T17:00:00Z'").run();
  assert.equal(await coverage(), "46 of 48 prices");
  db.prepare("UPDATE settlement_periods SET price_gbp_mwh=12 WHERE start_time='2026-12-28T17:00:00Z'").run();
  t.mock.timers.tick(1);
  assert.equal(await coverage(), "47 of 48 prices");
});

await test("only classified wind appears in the rankings and a 1% unknown share triggers a caveat", async (t) => {
  const ids = ["Wind", "Gas", "Unknown"];
  const from = "2026-12-28T17:15:00Z",
    to = "2026-12-28T17:45:00Z";
  const segments = ids.map((bmUnit) => ({ bmUnit, timeFrom: from, timeTo: to }));
  const plans = segments.map((row, i) => ({ ...row, levelFrom: [2000, 7901, 99][i], levelTo: [2000, 7901, 99][i] }));
  setup(t, {
    BOALF: segments.map((row) => ({
      ...row,
      soFlag: true,
      acceptanceNumber: 1,
      acceptanceTime: from,
      levelFrom: 0,
      levelTo: 0,
    })),
    physical: { data: plans },
    all: [
      { elexonBmUnit: "Wind", fuelType: "WIND", bmUnitName: "North <Farm>" },
      { elexonBmUnit: "Gas", fuelType: "CCGT", bmUnitName: "Gas station" },
    ],
  });
  for (const path of ["/", wind]) {
    const html = await (await get(path)).text();
    assert.match(html, /2\.0<small> GW<\/small><\/data> of wind held back/);
    assert.match(html, /Largest wind farm reductions/);
    assert.match(html, /North &lt;Farm&gt;/);
    assert.doesNotMatch(html, /Gas station|Known wind|no recorded fuel type/);
    assert.match(html, /About <data>£145,000\/hr<\/data> at the wholesale price/);
  }
  plans[1].levelFrom = plans[1].levelTo = 7900;
  plans[2].levelFrom = plans[2].levelTo = 100;
  const html = await (await get("/")).text();
  assert.match(html, /no recorded fuel type/);
  assert.doesNotMatch(html.split("<dialog")[0], /3 instructions/);
  assert.match(html, /3 instructions, newest first/);
});
