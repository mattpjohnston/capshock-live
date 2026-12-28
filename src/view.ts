import { chart, comparison, price, time } from "./chart.ts";
import { source, type Snapshot } from "./data.ts";
import { icon } from "./icons.ts";

const credits = [
  "Contains BMRS data © Elexon Limited copyright and database right 2026.",
  "Carbon Intensity data by NESO (CC BY 4.0).",
  "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
];
const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const colors = ["#53d3fc", "#ffb361", "#a98aff", "#5085ff", "#738095"];
const date = (s: Snapshot) =>
  new Date(s.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const logo = '<path fill="#39e6b0" d="M18 0 1 21h12L9 34l23-23H19L25 0Z"/>';
const brand = `<svg width="32" height="34" aria-hidden="true">${logo}</svg>CapShock<span>Live</span>`;
function metrics(s: Snapshot) {
  const wind = s.fuel?.mix[0]?.percent;
  const diff = s.deltaPercent;
  const stats = [
    [icon("bolt"), "Wholesale price", price(s.price), "p/kWh"],
    [
      icon(diff !== null && diff > 0 ? "up" : "down"),
      "vs Jan 2027 cap",
      diff === null ? "—" : (diff > 0 ? "+" : "") + diff.toFixed(1),
      "%",
    ],
    [icon("wind"), "Wind share", wind?.toFixed(1) ?? "—", "%"],
    [icon("pulse"), "Constraints", s.constraints?.length ?? "—", "/ 30 min"],
    [icon("leaf"), "Carbon intensity", s.carbon?.actual ?? "—", "gCO₂/kWh"],
  ];
  return `<dl class="stats" id="metrics">${stats.map(([svg, name, value, unit]) => `<div><dt>${svg}${name}</dt><dd>${value}<small>${unit}</small></dd></div>`).join("")}</dl>`;
}
function mix(s: Snapshot) {
  const f = s.fuel;
  let offset = 0;
  const arcs = f?.mix.map(({ percent }, i) => {
    const arc = `<circle cx="100" cy="100" r="86" pathLength="100" stroke="${colors[i]}" stroke-dasharray="${Math.max(0, percent - 0.65)} 100" stroke-dashoffset="${-offset}"/>`;
    offset += percent;
    return arc;
  });
  return `<section class="mix" id="mix"><div class="heading"><h2>GB grid fuel mix</h2><span class="timestamp">${icon("clock")}${f ? time(f.time) + " UTC" : "Unavailable"}</span></div>
    <div class="breakdown"><div class="donut"><svg viewBox="0 0 200 200" fill="none" stroke-width="23" aria-hidden="true"><circle cx="100" cy="100" r="86" stroke="#242e3e"/><g transform="rotate(-90 100 100)">${arcs?.join("") ?? ""}</g></svg>
      <div><b>${f ? (f.total / 1000).toFixed(2) : "—"}</b><span>GW total</span></div></div>
    <ul>${f?.mix.map((m, i) => `<li><i style="background:${colors[i]}"></i>${m.name}<b>${m.percent.toFixed(1)}%</b></li>`).join("") ?? "Fuel data unavailable"}</ul></div>
    <div class="supply">${icon("wind")} Wind generation <b>${f?.mix[0] ? (f.mix[0].mw / 1000).toFixed(2) + " GW" : "Unavailable"}</b></div></section>`;
}
function constraints(s: Snapshot) {
  const list = s.constraints;
  return `<section class="pulse"><div class="heading"><h2>${icon("pulse")}Constraint pulse</h2><button class="link" data-open="actions">View all ${icon("diagonal")}</button></div>
    <div id="latest">${
      list?.length
        ? list
            .slice(0, 4)
            .map(
              (a) =>
                `<div class="record"><time>${time(a.time)}</time><b>${escape(a.unit)}</b><span>SO flagged</span></div>`,
            )
            .join("")
        : `<p>${list ? "No flagged acceptances in the last 30 minutes." : "Constraint feed unavailable."}</p>`
    }</div>
  </section>`;
}
function curve(s: Snapshot) {
  return `<section class="prices"><div class="heading"><h2>GB wholesale price <small>p/kWh</small></h2>
    <div class="switch"><button aria-label="Price chart" aria-pressed="true" data-view="graph">${icon("chart")}</button><button aria-label="Price table" aria-pressed="false" data-view="table">${icon("table")}</button></div></div>
    <div id="market"><div class="legend"><span>Today · 24h UTC</span><span>Jan 2027 cap</span><button aria-label="About the price cap" data-open="about">${icon("info")}</button></div>
    <div class="graph">${chart(s)}</div>
    <div class="table" tabindex="0"><table><thead><tr><th>Time UTC</th><th>£/MWh</th><th>p/kWh</th></tr></thead><tbody>${s.prices.map((p) => `<tr><td>${time(p.start)}</td><td>${p.gbpMwh}</td><td>${p.penceKwh}</td></tr>`).join("")}</tbody></table>${s.prices.length ? "" : "Today's prices are unavailable."}</div>
    <div class="banner">${icon((s.deltaPercent ?? 0) > 0 ? "up" : "down")}<strong>${comparison(s)}</strong><span>${s.current ? (s.current.start.slice(0, 10) === s.at.slice(0, 10) ? "" : "Yesterday ") + time(s.current.start) + " UTC" : ""}</span></div></div></section>`;
}
function region() {
  return `<section class="region"><div class="heading"><h2>${icon("pin")}Regional grid mix</h2></div>
    <p>See the generation mix and carbon intensity in your area.</p>
    <div class="dock"><search><form id="lookup" aria-label="Postcode lookup"><input name="postcode" aria-label="Outward postcode" autocomplete="off" required maxlength="8" placeholder="Postcode, e.g. SW1A"><button aria-label="Look up postcode">${icon("arrow")}</button></form></search><button class="primary" data-open="alerts">${icon("bell")}Get alerts</button></div>
    <div id="local" role="status"></div></section>`;
}
function dialog(id: string, title: string, content: string) {
  return `<dialog id="${id}" aria-labelledby="${id}-title" closedby="any"><div class="heading"><h2 id="${id}-title">${title}</h2><button aria-label="Close" class="close">${icon("close")}</button></div>${content}</dialog>`;
}
function tools() {
  return (
    dialog(
      "share",
      "Share live card",
      `<img alt="Current GB grid snapshot" width="1200" height="675" loading="lazy"><div class="buttons"><button id="copy">${icon("copy")}Copy image</button><button class="primary" id="png">${icon("download")}Download PNG</button></div><div class="svg-link"><a href="/api/card.svg" download="capshock.svg">Download SVG</a></div><p role="status"></p>`,
    ) +
    dialog(
      "alerts",
      "Get price alerts",
      `<p>Sign up for the free negative price alert. We'll email you when alerts launch.</p><form id="signup" method="post"><label>Email address<input name="email" type="email" placeholder="you@example.com" required maxlength="254" autocomplete="email" autofocus></label><button class="primary">Sign up for alerts</button><p role="status"></p></form>
    <h3>CapShock Pro</h3><p>We plan to offer custom price alerts, full CSV and JSON history and a white-label embed.</p><p>Test checkout only. No live billing or Pro access.</p><div class="buttons"><button data-plan="monthly">£7/month</button><button data-plan="yearly">£19/year Early Pass</button></div><p role="status" id="checkout"></p>`,
    ) +
    dialog(
      "exports",
      "Export grid data",
      `<p>Download today's settlements and the latest generation mix.</p><div class="buttons"><a class="button" href="/api/export.csv" download>${icon("download")}CSV</a><a class="button" href="/api/export.json" download>${icon("download")}JSON</a></div>
    <h3>Journalist embed</h3><label>Live iframe<textarea id="frame" readonly rows="5" wrap="soft">&lt;iframe title="GB electricity grid" src="https://capshock.live/embed" width="100%" height="920"&gt;&lt;/iframe&gt;</textarea></label><a href="/embed">Preview embed ${icon("diagonal")}</a>`,
    )
  );
}
export function page(s: Snapshot, embed: boolean) {
  const complete = s.fuel && s.current && s.constraints && s.carbon;
  const below = s.deltaPercent !== null && s.deltaPercent < 0;
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${embed ? "GB electricity grid" : "CapShock Live | GB wholesale electricity and fuel mix"}</title>
    <meta name="description" content="Follow half-hourly GB wholesale electricity prices, the January 2027 Ofgem cap, generation and grid constraints.">
    <meta property="og:title" content="CapShock Live | GB wholesale electricity and the 1 Jan 2027 Ofgem cap">
    <meta property="og:description" content="The 1 Jan 2027 Ofgem price cap rises 26%, from £1,723 to £2,166 a year for a typical household. Follow live GB wholesale electricity prices, generation and grid constraints.">
    <meta property="og:type" content="website">
    <meta property="og:url" content="https://capshock-live.matthewjohnston89.workers.dev/">
    <meta property="og:image" content="https://capshock-live.matthewjohnston89.workers.dev/og.png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:type" content="image/png">
    <meta property="og:image:alt" content="CapShock Live: 1 Jan 2027 Ofgem price cap up 26%, typical annual bill £1,723 to £2,166">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="CapShock Live | GB wholesale electricity and the 1 Jan 2027 Ofgem cap">
    <meta name="twitter:description" content="The 1 Jan 2027 Ofgem price cap rises 26%, from £1,723 to £2,166 a year for a typical household. Follow live GB wholesale electricity prices, generation and grid constraints.">
    <meta name="twitter:image" content="https://capshock-live.matthewjohnston89.workers.dev/og.png">
    <meta name="twitter:image:alt" content="CapShock Live: 1 Jan 2027 Ofgem price cap up 26%, typical annual bill £1,723 to £2,166">
    <link rel="stylesheet" href="/style.css"><script defer src="/app.js"></script></head>
  <body class="${embed ? "embed" : ""}"><div class="wrap">
    ${
      embed
        ? ""
        : `<header><h1 aria-label="CapShock Live">${brand}</h1>
    <nav aria-label="Dashboard actions"><button data-open="exports">${icon("download")}Export</button><button data-open="share">${icon("share")}Share card</button><button class="primary" data-open="alerts">${icon("bell")}Get alerts</button></nav></header>`
    }
    <main class="${s.price === null ? "missing" : below ? "below" : "above"}">
    ${embed ? '<h1 class="sr">GB electricity grid</h1>' : ""}
    <div class="strip"><div id="status" class="${complete ? "live" : "delayed"}" data-at="${s.at}"><strong>${complete ? "Live" : "Partial data"}</strong><span>${date(s)} · ${time(s.at)} UTC</span></div>
    <button data-open="about" class="cap">1 Jan 2027 Ofgem cap <b>+26%</b><span>£2,166/yr</span>${icon("info")}</button></div>
    ${metrics(s)}<div class="panels">${mix(s)}${curve(s)}${constraints(s)}${embed ? "" : region()}</div>
    <div id="offline" role="status"></div></main>
    <footer>${embed ? "" : `<div><a href="mailto:support@capshock.live">Need a custom live data instrument? Fixed-scope commission</a><a href="mailto:support@capshock.live">support@capshock.live</a></div>`}
      ${credits.map((c) => `<span>${c}</span>`).join(" ")}</footer>
    ${dialog("about", "What the cap means", `<p>Ofgem's average Direct Debit electricity rate for January to March 2027 is ${s.cap}p/kWh. The typical annual gas and electricity bill rises £443 from £1,723 to £2,166, up 26%. Wholesale energy accounts for about £1,216 of that bill, or 56%.</p><p>The chart compares this retail rate with Elexon's half-hourly APXMIDP wholesale price. The gap does not measure household savings. Retail prices include network costs, tax and other charges.</p><p>We count positive generation and imports. Elexon's system operator flags cover constraints across all fuels and cannot establish wind curtailment on their own.</p><p id="samples">Carbon reading: ${s.carbon ? time(s.carbon.time) + " UTC" : "Unavailable"}. Prices show the start of each settlement period.</p><a href="${source}">Ofgem unit rates ${icon("diagonal")}</a>`)}
    ${dialog("actions", "Constraint acceptances", `<p>System operator flags in the last 30 minutes across all fuels. These include actions other than wind curtailment.</p><div class="scroll" tabindex="0"><table><thead><tr><th>UTC</th><th>BM unit</th><th>Acceptance</th></tr></thead><tbody id="records">${s.constraints?.length ? s.constraints.map((a) => `<tr><td>${time(a.time)}</td><td>${escape(a.unit)}</td><td>#${a.number}</td></tr>`).join("") : `<tr><td colspan="3">${s.constraints ? "No flagged acceptances." : "Constraint feed unavailable."}</td></tr>`}</tbody></table></div>`)}
    ${embed ? "" : tools()}</div></body></html>`;
}
export function card(s: Snapshot) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
    <rect width="1200" height="675" fill="#0b1018"/><g fill="#f5f8fd" font-family="Arial,sans-serif">
    <g transform="translate(67 39)">${logo}</g><text x="110" y="67" font-size="32" font-weight="bold">CapShock Live</text>
    <text x="1125" y="66" font-size="24" fill="#abb8ca" text-anchor="end">${date(s)} · ${time(s.at)} UTC</text>
    <text x="65" y="166" font-size="74" font-weight="bold">${price(s.price)}<tspan font-size="33"> p/kWh</tspan></text>
    <text x="1125" y="147" text-anchor="end" font-size="28">Wind ${s.fuel?.mix[0]?.percent.toFixed(1) ?? "—"}%   ·   Constraints ${s.constraints?.length ?? "—"}   ·   ${s.carbon?.actual ?? "—"} gCO₂/kWh</text>
    <text x="70" y="214" font-size="28" fill="${(s.deltaPercent ?? 1) < 0 ? "#37e6b0" : "#e0e5ee"}">${comparison(s)}</text>
    ${chart(s, true)}

    <text x="600" y="508" font-size="20" text-anchor="middle" fill="#abb8ca">${s.current ? "Settlement " + s.current.start.slice(0, 10) + " · " + time(s.current.start) + " UTC" : "Current price unavailable"}</text><text x="70" y="508" font-size="21">00:00 UTC</text><text x="1125" y="508" text-anchor="end" font-size="21">24:00 UTC</text>
    <text x="1125" y="616" font-size="28" text-anchor="end" fill="#37e6b0">capshock.live</text>
    ${credits.map((c, i) => `<text x="70" y="${562 + i * 30}" font-size="18" fill="#9eafc1">${c}</text>`).join("")}</g></svg>`;
}
