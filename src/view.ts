import { raw } from "hono/html";
import { renderToString } from "hono/jsx/dom/server";
import { credits, documentHtml, logo } from "./site.tsx";
import { home } from "./discovery.ts";
import { WindReading } from "./wind.tsx";
import { january } from "./rates.ts";
import { emailPattern, postcodePattern } from "./inputs.ts";
import { halfHour, iso, minute, periodStart, periods, type HistoryRange, type history } from "./archive.ts";
import { chart, price, time, today, type Series } from "./chart.ts";
import { source, type Snapshot } from "./data.ts";
import { icon } from "./icons.ts";

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const date = (s: Snapshot) =>
  new Date(s.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function stamp(value: string | undefined, s: Snapshot) {
  return value ? `${value.slice(0, 10) === s.at.slice(0, 10) ? "" : "Yesterday "}${time(value)} UTC` : "Unavailable";
}
function sample(value: string | undefined, s: Snapshot, delayMinutes = Infinity) {
  if (!value) return '<span class="source">Elexon, unavailable</span>';
  const age = Math.floor((Date.parse(s.at) - Date.parse(value)) / minute);
  const exact = stamp(value, s);
  const when = value.slice(0, 10) === s.at.slice(0, 10) ? "" : exact + ", ";
  return `<span class="source">Elexon, <time datetime="${value}" title="${exact}" data-age>${when}${age ? age + " min ago" : "just now"}</time>${age >= delayMinutes ? ' <span class="delay">Delayed</span>' : ""}</span>`;
}

export function mix(s: Snapshot) {
  const f = s.fuel,
    c = s.carbon;
  const end = c?.to ?? (c ? iso(Date.parse(c.time) + halfHour) : null);
  const band = c?.index?.replace(/\b\w/g, (letter) => letter.toUpperCase());
  return `<section class="mix" id="mix">
    <div class="heading"><h2>GB fuel mix</h2><data>${f ? (f.total / 1000).toFixed(2) : "—"}<small> GW</small></data></div>
    ${sample(f?.time, s, 10)}
    ${
      f
        ? `<ul>${f.mix
            .map(
              (
                m,
              ) => `<li><span>${m.name === "Interconnectors" ? "Imports" : m.name}</span><data>${(m.mw / 1000).toFixed(2)}<small> GW</small></data><data>${m.percent.toFixed(1)}<small>%</small></data>
      <div class="track" aria-hidden="true"><div style="width:${m.percent}%"></div></div></li>`,
            )
            .join("")}</ul>`
        : "<p>Waiting for generation data.</p>"
    }
    <div class="carbon"><h3>Carbon intensity</h3>${band ? `<span class="band">${escape(band)}</span>` : ""}<data>${c?.actual ?? "—"}<small> gCO₂/kWh</small></data></div>
    <span class="source">NESO, ${c && end ? `<time datetime="${c.time}" title="${stamp(c.time, s)}">${stamp(c.time, s).replace(" UTC", "")}–${time(end)} UTC</time>${Date.parse(s.at) - Date.parse(end) >= halfHour ? ' <span class="delay">Delayed</span>' : ""}` : "unavailable"}</span>
    </section>`;
}
function technicalLog(s: Snapshot) {
  const list = s.constraints;
  const rows = list?.length
    ? list
        .map(
          (a) =>
            `<tr><td><time datetime="${a.time}">${time(a.time)}</time></td><td>${escape(a.unit)}</td><td>#${a.number}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="3">${list ? "No instructions covered the last 30 minutes." : "Instructions unavailable."}</td></tr>`;
  const v = s.turnDown;
  return `<div id="log-summary"><p>These instructions overlap the last 30 minutes. We compare each generator’s planned output with its latest instruction at each point in time.</p>
    <p>${v ? `<time>${time(v.from)}–${time(v.to)} UTC</time>. ${v.benchmarkGbpMwh !== null && v.benchmarkAt ? `Wholesale value uses <data>£${price(v.benchmarkGbpMwh)}<small>/MWh</small></data> at <time>${stamp(v.benchmarkAt, s)}</time>. Actual payments can differ.` : "Wholesale value unavailable."}` : "Output plans unavailable."}</p></div>
    <div class="scroll" tabindex="0" role="region" aria-label="Grid instructions"><table><thead><tr><th>Issued UTC</th><th>BM unit</th><th>Acceptance</th></tr></thead><tbody id="records">${rows}</tbody></table></div>
    <p id="log-end">${list?.length ? `${list.length} ${list.length === 1 ? "instruction" : "instructions"}, newest first` : ""}</p>`;
}

function constraints(s: Snapshot) {
  return `<section class="pulse"><div class="heading"><h2>Grid bottlenecks</h2><button class="link" data-open="actions">View technical log</button></div>
    <div id="bottlenecks">${renderToString(WindReading({ s }))}</div></section>`;
}

export function settlement(start: string) {
  return time(start) + "–" + time(iso(Date.parse(start) + halfHour)) + " UTC";
}

export function coverageHint(at: string, latest: string | undefined, count: number, expected: number) {
  const now = Date.parse(at);
  const current = periodStart(now);
  // Only the open slot can be unpublished during the first minute.
  const publishing =
    now - current < minute && count === expected - 1 && (expected === 1 || latest === iso(current - halfHour));
  return count === expected || publishing ? "" : count + " of " + expected + " prices";
}

type Archive = Awaited<ReturnType<typeof history>>;

const spanStamp = (value: string) => value.slice(0, 10) + " " + time(value);
function curve(s: Snapshot, range: HistoryRange, archive: Archive | null, embed: boolean, pro: boolean) {
  const fallback = range === "24h" && !archive?.points.length;
  const series: Series = fallback
    ? today(s)
    : {
        start: archive ? Date.parse(archive.window_from) : Date.parse(s.at) - periods[range] * halfHour,
        periods: periods[range],
        points:
          archive?.points.flatMap((row) =>
            row.price_gbp_mwh === null
              ? []
              : [
                  {
                    start: row.start_time,
                    gbpMwh: row.price_gbp_mwh,
                    penceKwh: Number((row.price_gbp_mwh / 10).toFixed(3)),
                  },
                ],
          ) ?? [],
      };
  const delayed = s.current && Date.parse(s.at) - Date.parse(s.current.start) >= 2 * halfHour;
  const expected = fallback ? 1 + (periodStart(Date.parse(s.at)) - series.start) / halfHour : series.periods;
  const coverage =
    !archive && !fallback
      ? "Archive unavailable"
      : coverageHint(s.at, series.points.at(-1)?.start, series.points.length, expected);
  const negatives = series.points.filter((p) => p.penceKwh < 0);
  const low = Math.min(...negatives.map((p) => p.penceKwh));
  const rows = series.points
    .toReversed()
    .map(
      (p) =>
        `<tr data-slot="${(Date.parse(p.start) - series.start) / halfHour}" data-gbp="${p.gbpMwh.toFixed(2)}" data-pence="${p.penceKwh.toFixed(3)}"><td><time datetime="${p.start}">${fallback ? time(p.start) : spanStamp(p.start).slice(5)}</time></td><td>${price(p.gbpMwh)}</td><td>${price(p.penceKwh)}</td></tr>`,
    )
    .join("");
  return `<section class="prices"><div class="heading"><h2>GB wholesale price</h2>
    <div class="switch"><button aria-label="Price chart" aria-pressed="true" data-view="graph">Chart</button><button aria-label="Price table" aria-pressed="false" data-view="table">Table</button></div></div>
    <div id="quote"><div class="quote"><data>${price(s.price)}<small>p/kWh</small></data>
      <p>${s.price === null ? "Current price unavailable." : s.price < 0 ? "<strong>Negative wholesale price</strong>" : "Wholesale only."} The January retail cap of <data>${s.cap}<small> p/kWh</small></data> includes network and other costs.</p></div>
      <div id="status" class="${delayed ? "delayed" : ""}" data-at="${s.at}"><strong>${delayed ? "Delayed" : s.current ? "Live" : "Unavailable"}</strong><span class="source">Elexon, ${s.current ? `<time datetime="${s.current.start}" title="${stamp(s.current.start, s)}">${s.current.start.slice(0, 10) === s.at.slice(0, 10) ? "" : "Yesterday "}${settlement(s.current.start)}</time>` : "unavailable"}</span></div></div>
    <div id="offline" role="status"></div>
    <div class="range"><nav aria-label="Price range">${Object.keys(periods)
      .map((r) => `<a href="?range=${r}"${r === range ? ' aria-current="page"' : ""}>${r}</a>`)
      .join("")}</nav>
    <div id="coverage">${coverage}</div></div>
    <div class="graph">${chart(s, false, series)}</div>
    <div class="table" tabindex="0"><table aria-label="Elexon BMRS wholesale settlements"><caption id="row-count">${series.points.length} ${series.points.length === 1 ? "half-hour" : "half-hours"}, newest first</caption><thead><tr><th>Time UTC</th><th>£/MWh</th><th>p/kWh</th></tr></thead><tbody id="settlements">${rows || '<tr><td colspan="3">No prices in this range</td></tr>'}</tbody></table></div>
    <div id="negative">${negatives.length ? `<span>${negatives.length} negative ${negatives.length === 1 ? "half-hour" : "half-hours"}, low of <data>${low}<small> p/kWh</small></data></span>${embed ? "" : `<button class="link" data-open="alerts">${pro ? "Set alert" : "Alert waitlist"}</button>`}` : ""}</div>
    <div class="cap"><span>Typical gas and electricity bill <data>£2,166<small>/yr</small></data>, up <data>26<small>%</small></data> from <data>£1,723</data> in Oct–Dec 2026</span>
    <div class="secondary"><button data-open="about">About the price cap ${icon("info")}</button>${embed ? "" : shareButtons}</div></div>
  </section>`;
}
const shareButtons = `<button data-open="exports">${icon("download")}<span>Export</span></button><button data-open="share">${icon("share")}<span>Share card</span></button>`;
function region() {
  return `<section class="region"><div class="heading"><h2>Your January rates</h2></div>
    <search><form id="lookup" action="/api/regional" aria-label="Postcode lookup"><label for="postcode">Enter your GB postcode (e.g. SW1A or SW1A 1AA)</label>
    <input id="postcode" name="postcode" autocomplete="postal-code" autocapitalize="characters" spellcheck="false" required pattern="${postcodePattern.source}"><button aria-label="Look up postcode">Look up</button></form></search>
    <div id="local" role="status"></div>
    <div id="spread">
    <a class="source" href="${january.sourceUrl}">Ofgem, Jan–Mar 2027 across 14 regions</a>
    <dl class="readings"><div><dt>Electricity</dt><dd><data>${january.unit}<small>/kWh</small></data></dd></div>
    <div><dt>Standing charge</dt><dd><data>${january.standing}<small>/day</small></data></dd></div></dl></div>
    </section>`;
}
function dialog(id: string, title: string, content: string) {
  return `<dialog id="${id}" aria-labelledby="${id}-title" closedby="any"><div class="heading"><h2 id="${id}-title">${title}</h2><button aria-label="Close" class="close">${icon("close")}</button></div>${content}</dialog>`;
}
function tools(live: boolean, below: number | null | undefined, range: HistoryRange) {
  const embedPath = range === "24h" ? "/embed" : "/embed?range=" + range;
  const pro = below !== undefined;
  return (
    dialog(
      "share",
      "Share live card",
      `<img alt="Current GB grid snapshot" width="1200" height="675" loading="lazy"><div class="buttons"><button id="copy">${icon("copy")}Copy image</button><button id="png">${icon("download")}Download PNG</button></div><div class="svg-link"><a href="/api/card.svg" download="capshock.svg">Download SVG</a></div><p role="status"></p>`,
    ) +
    dialog(
      "alerts",
      pro ? "CapShock Pro" : "Join the alert waitlist",
      pro
        ? `<p>${live ? "Pro access is active." : "Test access only."} Keep this page open to see price alerts. Use Export to download the full archive.</p>
      <form id="watch" method="post"><label>Alert below (p/kWh)<input type="number" required step="0.001" min="-10000" max="10000" name="below" value="${below ?? 0}"></label><p>Use zero for negative prices.</p>
      <div class="buttons"><button type="submit">Save alert</button><button type="submit" value="off" formnovalidate>Turn off</button></div>
      <p role="status">${below === null ? "Alerts are off." : "Alert set below " + below + " p/kWh."}</p></form>`
        : `<p>We'll email you when free negative price alerts launch.</p><form id="signup" method="post"><label>Email address<input pattern="${emailPattern.source}" name="email" type="email" placeholder="you@example.com" required autocomplete="email" autofocus></label><button class="primary">Join waitlist</button><p id="signup-status" role="status"></p></form>
    <h3>CapShock Pro</h3><p>Set a price alert on this page and download all archived settlements in CSV or JSON. Alerts run while the dashboard is open.</p>${live ? "" : "<p>Test checkout only. No live billing or Pro access.</p>"}<div class="buttons"><button data-plan="monthly">£7/month</button><button data-plan="yearly">£19/year Early Pass</button></div><p role="status" id="checkout"></p>`,
    ) +
    dialog(
      "exports",
      "Export grid data",
      `<p>Download today's half-hourly prices and the latest fuel mix.</p><div class="buttons"><a class="button" href="/api/export.csv" download>${icon("download")}CSV</a><a class="button" href="/api/export.json" download>${icon("download")}JSON</a></div>
    ${pro ? '<h3>Full settlement archive</h3><div class="buttons"><a class="button" href="/api/pro/export.csv" download>History CSV</a><a class="button" href="/api/pro/export.json" download>History JSON</a></div>' : ""}
    <h3>Journalist embed</h3><label>Live iframe<textarea id="frame" readonly rows="7" wrap="soft">&lt;iframe title="GB electricity grid" src="https://capshock.live${embedPath}" width="100%" height="920"&gt;&lt;/iframe&gt;</textarea></label><div class="embed-tools"><button id="copy-code">${icon("copy")}Copy embed code</button><a href="${embedPath}">Preview embed</a></div><p role="status" id="copied"></p>`,
    )
  );
}
export function page(
  s: Snapshot,
  embed: boolean,
  range: HistoryRange,
  archive: Archive | null,
  live: boolean,
  threshold: number | null | undefined,
) {
  const content = `
    ${!embed ? `<div id="pro-update" role="status"></div><div id="alarm" role="alert" data-below="${threshold ?? ""}" data-price="${s.price ?? ""}"></div>` : ""}
    <main>
    ${embed ? '<h1 class="sr">GB electricity grid</h1>' : ""}
    ${embed ? "" : '<noscript><p>Open the <a href="/ofgem-price-cap-q1-2027">regional rates table</a> or download the <a href="/api/card.svg">share card</a>, <a href="/api/export.csv">CSV</a> or <a href="/api/export.json">JSON</a>.</p></noscript>'}
    <div class="market">${curve(s, range, archive, embed, threshold !== undefined)}${constraints(s)}</div>
    <div class="generation">${embed ? "" : region()}${mix(s)}</div></main>
    ${dialog("about", "What the cap means", `<p>Ofgem's average Direct Debit electricity rate for January to March 2027 is ${s.cap}p/kWh. The typical annual gas and electricity bill rises £443 from £1,723 to £2,166, up 26%. Wholesale energy accounts for about £1,216 of that bill, or 56%.</p><p>The chart compares this retail rate with the half-hourly APXMIDP wholesale price from Elexon BMRS. The gap does not measure household savings. Retail prices include network costs, tax and other charges.</p><p>NESO Carbon Intensity rates the grid for each half-hour. We count positive generation and imports. To estimate power held back, we compare Elexon’s accepted instructions (BOALF) with generators’ notified output plans (PN). We count reductions for wind units with a system operator flag. The wholesale estimate values that energy at the latest market price. Actual payments can differ.</p><p>Times show the start of each settlement period in UTC.</p><a href="${source}">Ofgem unit rates ${icon("diagonal")}</a>`)}
    ${dialog("actions", "Technical log", technicalLog(s))}
    ${embed ? "" : tools(live, threshold, range)}`;
  return documentHtml(
    {
      title: embed ? "GB electricity grid" : "CapShock Live, GB wholesale electricity and fuel mix",
      description:
        "Follow half-hourly GB wholesale electricity prices, the January 2027 Ofgem cap, generation and grid bottlenecks.",
      trail: [home],
      readings: [{ name: "January 2027 electricity cap", value: s.cap, unitText: "p/kWh" }, ...wholesaleReadings(s)],
    },
    raw(content),
    embed
      ? { embed }
      : {
          actions: `${shareButtons}<button class="primary" data-open="alerts">${threshold === undefined ? "Join alert waitlist" : "Price alerts"}</button>`,
        },
  );
}

export function wholesaleReadings(s: Snapshot) {
  return s.current
    ? [
        {
          name: "GB wholesale electricity, " + s.current.start.slice(0, 10) + " " + settlement(s.current.start),
          value: Number(price(s.current.penceKwh).replaceAll(",", "")),
          unitText: "p/kWh",
        },
      ]
    : [];
}
export function card(s: Snapshot) {
  const facts = [
    ["Wind", s.fuel?.mix[0] ? `${s.fuel.mix[0].percent.toFixed(1)}%` : "—", "Elexon BMRS", s.fuel?.time],
    [
      "Grid instructions",
      s.constraints ? `${s.constraints.length} in 30 min` : "—",
      "Elexon BMRS",
      s.constraints?.length === 0 ? s.at : s.constraints?.[0]?.time,
    ],
    ["Carbon", s.carbon ? `${s.carbon.actual} gCO₂/kWh` : "—", "NESO Carbon Intensity", s.carbon?.time],
  ] as const;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
    <rect width="1200" height="675" fill="#090c11"/><g fill="#f5f6f7" font-family="Instrument Sans,Arial,sans-serif">
    <g transform="translate(67 39)">${logo}</g><text x="110" y="67" font-size="32" font-weight="bold">CapShock Live</text>
    <text x="1125" y="66" font-family="Paper Mono,monospace" font-size="22" fill="#b2b7ba" text-anchor="end">${date(s)}  ${time(s.at)} UTC</text>
    <g font-family="Paper Mono,monospace">
    <text x="65" y="161" font-size="64" font-weight="500">${price(s.price)}<tspan font-size="24" font-weight="400"> p/kWh</tspan></text>
    <text x="70" y="201" font-size="22" fill="#b2b7ba">${s.price === null ? "Price unavailable" : s.price < 0 ? "Negative price" : "GB electricity"}</text>
    ${facts
      .map(
        ([label, value, provider, at], i) => `<g transform="translate(${604 + i * 260} 0)" text-anchor="end">
      <text y="108" font-size="18" font-family="Instrument Sans,Arial,sans-serif">${label}</text>
      <text y="144" font-size="24" font-weight="500">${value}</text><g font-size="16" fill="#b2b7ba">
      <text y="173">${provider}</text><text y="197">${stamp(at, s)}</text></g></g>`,
      )
      .join("")}
    ${chart(s, true)}
    <text x="600" y="508" font-size="19" text-anchor="middle" fill="#b2b7ba">Wholesale only. Elexon BMRS    ${s.current ? settlement(s.current.start) : "Unavailable"}</text><text x="70" y="508" font-size="18">00:00 UTC</text><text x="1125" y="508" text-anchor="end" font-size="18">24:00 UTC</text></g>
    <text x="1125" y="616" font-size="28" text-anchor="end">capshock.live</text>
    ${credits.map((c, i) => `<text x="70" y="${562 + i * 30}" font-size="18" fill="#b2b7ba">${c}</text>`).join("")}</g></svg>`;
}
