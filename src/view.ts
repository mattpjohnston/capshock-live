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
const logo = '<path fill="#43e6ac" d="M18 0 1 21h12L9 34l23-23H19L25 0Z"/>';
const brand = `<svg width="24" height="24" viewBox="0 0 32 34" aria-hidden="true">${logo}</svg>CapShock Live`;
const date = (s: Snapshot) =>
  new Date(s.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function stamp(value: string | undefined, s: Snapshot) {
  return value ? `${value.slice(0, 10) === s.at.slice(0, 10) ? "" : "Yesterday "}${time(value)} UTC` : "Unavailable";
}
function sample(value: string | undefined, s: Snapshot, provider = "Elexon BMRS") {
  return `<div class="source"><span>${provider}</span><time${value ? ` datetime="${value}"` : ""}>${stamp(value, s)}</time></div>`;
}
function mix(s: Snapshot) {
  const f = s.fuel;
  return `<section class="mix" id="mix">
    <div class="heading"><h2>GB fuel mix</h2><data>${f ? (f.total / 1000).toFixed(2) : "—"} <small>GW</small></data></div>
    ${sample(f?.time, s)}
    ${
      f
        ? `<ul>${f.mix
            .map(
              (
                m,
              ) => `<li><span>${m.name}</span><data>${(m.mw / 1000).toFixed(2)} <small>GW</small></data><data>${m.percent.toFixed(1)}<small>%</small></data>
      <div class="track" aria-hidden="true"><div style="width:${m.percent}%"></div></div></li>`,
            )
            .join("")}</ul>`
        : "<p>Waiting for generation data.</p>"
    }
    </section>
    <section class="carbon" id="carbon"><div class="heading"><h2>Carbon intensity</h2><data>${s.carbon?.actual ?? "—"} <small>gCO₂/kWh</small></data></div>
      ${sample(s.carbon?.time, s, "NESO Carbon Intensity")}</section>`;
}
function actions(s: Snapshot, limit?: number) {
  const list = s.constraints;
  return list?.length
    ? list
        .slice(0, limit)
        .map(
          (a) =>
            `<tr><td><time datetime="${a.time}">${time(a.time)}</time></td><td>${escape(a.unit)}</td><td>#${a.number}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="3">${list ? "No flagged acceptances in the last 30 minutes." : "Constraint data unavailable."}</td></tr>`;
}
function actionTable(s: Snapshot, all = false) {
  return `<table aria-label="System operator flagged acceptances"><thead><tr><th>Time UTC</th><th>BM unit</th><th>Acceptance</th></tr></thead><tbody id="${all ? "records" : "latest"}">${actions(s, all ? undefined : 4)}</tbody></table>`;
}
function constraints(s: Snapshot) {
  return `<section class="pulse"><div class="heading"><h2>Grid constraints</h2><button class="link" data-open="actions">View all ${icon("diagonal")}</button></div>
    <div id="count"><p><data>${s.constraints?.length ?? "—"}</data> flagged acceptances in the last <small>30 min</small></p>${sample(s.constraints ? s.at : undefined, s)}</div>
    ${actionTable(s)}</section>`;
}
function curve(s: Snapshot) {
  const complete = s.fuel && s.current && s.constraints && s.carbon;
  return `<section class="prices"><div class="heading"><h2>GB wholesale price</h2>
    <div class="switch"><button aria-label="Price chart" aria-pressed="true" data-view="graph">Chart</button><button aria-label="Price table" aria-pressed="false" data-view="table">Table</button></div></div>
    <div id="quote"><div class="quote"><data>${price(s.price)}<small>p/kWh</small></data><strong>${comparison(s).replace(/^([\d.]+)%/, "<data>$1<small>%</small></data>")}</strong></div>
      <div id="status" data-at="${s.at}"><strong>${complete ? "Live" : "Partial data"}</strong>
        <span>Elexon BMRS</span><time>${date(s)}</time><time>${stamp(s.current?.start, s)}</time>
      </div></div>
    <div id="offline" role="status"></div>
    <div class="graph">${chart(s)}</div>
    <div class="table" tabindex="0"><table aria-label="Elexon BMRS wholesale settlements"><thead><tr><th>Time UTC</th><th>£/MWh</th><th>p/kWh</th></tr></thead><tbody id="settlements">${s.prices.map((p) => `<tr><td>${time(p.start)}</td><td>${p.gbpMwh}</td><td>${p.penceKwh}</td></tr>`).join("") || '<tr><td colspan="3">No prices available for today</td></tr>'}</tbody></table></div>
    <div class="cap"><button data-open="about">About the price cap ${icon("info")}</button><span>Typical bill</span><data>£2,166<small>/yr</small></data><data>+26<small>%</small></data></div>
  </section>`;
}
function region() {
  return `<section class="region"><h2>Regional grid mix</h2>
    <p>Enter the first part of your postcode.</p>
    <search><form id="lookup" aria-label="Postcode lookup"><input name="postcode" aria-label="Outward postcode" aria-describedby="local" autocomplete="off" required maxlength="8" placeholder="e.g. SW1A"><button aria-label="Look up postcode">Look up ${icon("arrow")}</button></form></search>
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
      `<img alt="Current GB grid snapshot" width="1200" height="675" loading="lazy"><div class="buttons"><button id="copy">${icon("copy")}Copy image</button><button id="png">${icon("download")}Download PNG</button></div><div class="svg-link"><a href="/api/card.svg" download="capshock.svg">Download SVG</a></div><p role="status"></p>`,
    ) +
    dialog(
      "alerts",
      "Get price alerts",
      `<p>Sign up for the free negative price alert. We'll email you when alerts launch.</p><form id="signup" method="post"><label>Email address<input aria-describedby="signup-status" name="email" type="email" placeholder="you@example.com" required maxlength="254" autocomplete="email" autofocus></label><button class="primary">Sign up for alerts</button><p id="signup-status" role="status"></p></form>
    <h3>CapShock Pro</h3><p>We plan to offer custom price alerts, full CSV and JSON history and a white-label embed.</p><p>Test checkout only. No live billing or Pro access.</p><div class="buttons"><button data-plan="monthly">£7/month</button><button data-plan="yearly">£19/year Early Pass</button></div><p role="status" id="checkout"></p>`,
    ) +
    dialog(
      "exports",
      "Export grid data",
      `<p>Download today's settlements and the latest generation mix.</p><div class="buttons"><a class="button" href="/api/export.csv" download>${icon("download")}CSV</a><a class="button" href="/api/export.json" download>${icon("download")}JSON</a></div>
    <h3>Journalist embed</h3><label>Live iframe<textarea id="frame" readonly rows="7" wrap="soft">&lt;iframe title="GB electricity grid" src="https://capshock.live/embed" width="100%" height="920"&gt;&lt;/iframe&gt;</textarea></label><a href="/embed">Preview embed ${icon("diagonal")}</a>`,
    )
  );
}
export function page(s: Snapshot, embed: boolean) {
  const below = s.deltaPercent !== null && s.deltaPercent < 0;
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${embed ? "GB electricity grid" : "CapShock Live, GB wholesale electricity and fuel mix"}</title>
    <meta name="description" content="Follow half-hourly GB wholesale electricity prices, the January 2027 Ofgem cap, generation and grid constraints.">
    <meta property="og:title" content="CapShock Live, GB wholesale electricity and the 1 Jan 2027 Ofgem cap">
    <meta property="og:description" content="The 1 Jan 2027 Ofgem price cap rises 26%, from £1,723 to £2,166 a year for a typical household. Follow live GB wholesale electricity prices, generation and grid constraints.">
    <meta property="og:type" content="website">
    <meta property="og:url" content="https://capshock-live.matthewjohnston89.workers.dev/">
    <meta property="og:image" content="https://capshock-live.matthewjohnston89.workers.dev/og.png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:type" content="image/png">
    <meta property="og:image:alt" content="CapShock Live: 1 Jan 2027 Ofgem price cap up 26%, typical annual bill £1,723 to £2,166">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="CapShock Live, GB wholesale electricity and the 1 Jan 2027 Ofgem cap">
    <meta name="twitter:description" content="The 1 Jan 2027 Ofgem price cap rises 26%, from £1,723 to £2,166 a year for a typical household. Follow live GB wholesale electricity prices, generation and grid constraints.">
    <meta name="twitter:image" content="https://capshock-live.matthewjohnston89.workers.dev/og.png">
    <meta name="twitter:image:alt" content="CapShock Live: 1 Jan 2027 Ofgem price cap up 26%, typical annual bill £1,723 to £2,166">
    <link rel="icon" href="/favicon.ico" type="image/x-icon">
    <link rel="preload" href="/fonts/paper.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/sans.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/style.css"><script defer src="/app.js"></script></head>
  <body class="${embed ? "embed" : ""}"><div class="wrap">
    ${
      embed
        ? ""
        : `<header><h1 aria-label="CapShock Live">${brand}</h1>
    <nav aria-label="Dashboard actions"><button aria-label="Export" data-open="exports">${icon("download")}<span>Export</span></button><button aria-label="Share card" data-open="share">${icon("share")}<span>Share card</span></button><button class="primary" data-open="alerts">Get alerts</button></nav></header>`
    }
    <main class="${s.price === null ? "missing" : below ? "below" : "above"}">
    ${embed ? '<h1 class="sr">GB electricity grid</h1>' : ""}
    ${curve(s)}<div class="generation">${mix(s)}</div>${constraints(s)}${embed ? "" : region()}</main>
    <footer>${embed ? "" : `<div><a href="mailto:support@capshock.live">Need a custom live data instrument? Fixed-scope commission</a><a href="mailto:support@capshock.live">support@capshock.live</a></div>`}
      ${credits.map((c) => `<span>${c}</span>`).join(" ")}</footer>
    ${dialog("about", "What the cap means", `<p>Ofgem's average Direct Debit electricity rate for January to March 2027 is ${s.cap}p/kWh. The typical annual gas and electricity bill rises £443 from £1,723 to £2,166, up 26%. Wholesale energy accounts for about £1,216 of that bill, or 56%.</p><p>The chart compares this retail rate with Elexon's half-hourly APXMIDP wholesale price. The gap does not measure household savings. Retail prices include network costs, tax and other charges.</p><p>We count positive generation and imports. Elexon's system operator flags cover constraints across all fuels and cannot establish wind curtailment on their own.</p><p>Times show the start of each settlement period in UTC.</p><a href="${source}">Ofgem unit rates ${icon("diagonal")}</a>`)}
    ${dialog("actions", "Constraint acceptances", `<p>Elexon BMRS flags these actions across all fuels. They include actions other than wind curtailment.</p><div class="scroll" tabindex="0">${actionTable(s, true)}</div>`)}
    ${embed ? "" : tools()}</div></body></html>`;
}
export function card(s: Snapshot) {
  const facts = [
    ["Wind", s.fuel?.mix[0] ? `${s.fuel.mix[0].percent.toFixed(1)}%` : "—", "Elexon BMRS", s.fuel?.time],
    [
      "Constraints",
      s.constraints ? `${s.constraints.length} in 30 min` : "—",
      "Elexon BMRS",
      s.constraints ? s.at : undefined,
    ],
    ["Carbon", s.carbon ? `${s.carbon.actual} gCO₂/kWh` : "—", "NESO Carbon Intensity", s.carbon?.time],
  ] as const;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
    <rect width="1200" height="675" fill="#101112"/><g fill="#f5f6f7" font-family="Instrument Sans,Arial,sans-serif">
    <g transform="translate(67 39)">${logo}</g><text x="110" y="67" font-size="32" font-weight="bold">CapShock Live</text>
    <text x="1125" y="66" font-family="Paper Mono,monospace" font-size="22" fill="#b2b7ba" text-anchor="end">${date(s)}  ${time(s.at)} UTC</text>
    <g font-family="Paper Mono,monospace">
    <text x="65" y="161" font-size="64" font-weight="500">${price(s.price)}<tspan font-size="24" font-weight="400"> p/kWh</tspan></text>
    <text x="70" y="201" font-size="22" fill="${(s.deltaPercent ?? 1) < 0 ? "#43e6ac" : "#f5f6f7"}">${comparison(s)}</text>
    ${facts
      .map(
        ([label, value, provider, at], i) => `<g transform="translate(${604 + i * 260} 0)" text-anchor="end">
      <text y="108" font-size="18" font-family="Instrument Sans,Arial,sans-serif">${label}</text>
      <text y="144" font-size="24" font-weight="500">${value}</text><g font-size="16" fill="#b2b7ba">
      <text y="173">${provider}</text><text y="197">${stamp(at, s)}</text></g></g>`,
      )
      .join("")}
    ${chart(s, true)}
    <text x="600" y="508" font-size="19" text-anchor="middle" fill="#b2b7ba">Elexon BMRS    ${stamp(s.current?.start, s)}</text><text x="70" y="508" font-size="18">00:00 UTC</text><text x="1125" y="508" text-anchor="end" font-size="18">24:00 UTC</text></g>
    <text x="1125" y="616" font-size="28" text-anchor="end">capshock.live</text>
    ${credits.map((c, i) => `<text x="70" y="${562 + i * 30}" font-size="18" fill="#b2b7ba">${c}</text>`).join("")}</g></svg>`;
}
