import { raw } from "hono/html";
import { renderToString } from "hono/jsx/dom/server";
import { credits, documentHtml } from "./site.tsx";
import { bmrs, home, neso, origin, pageModified } from "./discovery.ts";
import { WindFarms, WindReading, windSummary } from "./wind.tsx";
import { january } from "./rates.ts";
import { emailPattern, postcodePattern } from "./inputs.ts";
import { halfHour, iso, minute, periodStart, periods, type HistoryRange, type Archive } from "./archive.ts";
import { chart, utcDate, price, priceSeries, stampDate, sterling, time } from "./chart.ts";
import { capExpiry, source, type Snapshot } from "./data.ts";
import { icon, logo } from "./icons.ts";

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function stamp(value: string | undefined, s: Snapshot) {
  return value ? `${value.slice(0, 10) === s.at.slice(0, 10) ? "" : "Yesterday "}${time(value)} UTC` : "Unavailable";
}
export function mix(s: Snapshot) {
  const f = s.fuel,
    c = s.carbon;
  const fuelAge = f ? Math.floor((Date.parse(s.at) - Date.parse(f.time)) / minute) : 0;
  const fuelTime = f ? `<time datetime="${f.time}">${stamp(f.time, s)}</time>` : "unavailable";
  const carbonTime = c ? `<time datetime="${c.time}">${settlement(c.time, s.at)}</time>` : "unavailable";
  const band = c?.index?.replace(/\b\w/g, (letter) => letter.toUpperCase());
  return `<section class="mix" id="mix">
    <div class="heading"><h2>GB fuel mix</h2><data>${f ? (f.total / 1000).toFixed(2) : "—"}<small> GW</small></data></div>
    <span class="source"><a href="${bmrs}">Elexon BMRS, ${fuelTime}</a>${f ? `<span data-age>, ${fuelAge ? fuelAge + " min ago" : "just now"}</span>` : ""}${fuelAge >= 10 ? ' <span class="delay">Delayed</span>' : ""}</span>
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
    <span class="source"><a href="${neso}">NESO Carbon Intensity, ${carbonTime}</a>${c && Date.parse(s.at) - Date.parse(c.time) >= 2 * halfHour ? ' <span class="delay">Delayed</span>' : ""}</span>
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
    <p>${v ? `<time>${time(v.from)}–${time(v.to)} UTC</time>. ${v.benchmarkGbpMwh !== null && v.benchmarkAt ? `Wholesale value uses <data>${sterling(v.benchmarkGbpMwh)}<small>/MWh</small></data> at <time>${stamp(v.benchmarkAt, s)}</time>. Actual payments can differ.` : "Wholesale value unavailable."}` : "Output plans unavailable."}</p></div>
    <div class="scroll" tabindex="0" role="region" aria-label="Grid instructions"><table><thead><tr><th>Issued UTC</th><th>BM unit</th><th>Acceptance</th></tr></thead><tbody id="records">${rows}</tbody></table></div>
    <p id="log-end">${list?.length ? `${list.length} ${list.length === 1 ? "instruction" : "instructions"}, newest first` : ""}</p>`;
}

function constraints(s: Snapshot) {
  return `<section class="pulse"><div class="heading"><h2>Grid bottlenecks</h2><button class="link" data-open="actions">View technical log</button></div>
    <div id="bottlenecks">${renderToString(WindReading({ s }))}</div></section>`;
}

export function settlement(start: string, asOf?: string) {
  const prefix = asOf && start.slice(0, 10) !== asOf.slice(0, 10) ? "Yesterday " : "";
  return prefix + time(start) + "–" + time(iso(Date.parse(start) + halfHour)) + " UTC";
}

export function coverageHint(at: string, latest: string | undefined, count: number, expected: number) {
  const now = Date.parse(at);
  const current = periodStart(now);
  // Only the open slot can be unpublished during the first minute.
  const publishing = now - current < minute && count === expected - 1 && latest === iso(current - halfHour);
  return count === expected || publishing ? "" : count + " of " + expected + " prices";
}

function priceStatus(s: Snapshot) {
  if (!s.current) return "Unavailable";
  return Date.parse(s.at) - Date.parse(s.current.start) >= 2 * halfHour ? "Delayed" : "Live";
}

function headline(s: Snapshot) {
  const when = priceStatus(s) === "Live" ? "live" : "last recorded";
  const subject = `The <span>${when}</span> GB wholesale electricity price`;
  if (!s.current || s.price === null) return "The live GB wholesale electricity price is unavailable.";
  if (s.price <= 0 || s.deltaPercent === null)
    return `${subject} is ${s.price < 0 ? "negative, at " : ""}${price(s.price)} p/kWh.`;
  const delta = s.deltaPercent;
  const gap = Math.round(Math.abs(delta));
  const comparison =
    gap === 0
      ? "close to"
      : `<strong class="${delta < 0 ? "below" : "above"}">${gap}% ${delta < 0 ? "below" : "above"}</strong>`;
  const start = s.current.start;
  return `${subject} for ${settlement(start)} on ${utcDate(start)} is <data>${price(s.price)} p/kWh</data>, ${comparison} the GB average Direct Debit rate of <data>${s.cap} p/kWh</data> for Q1 2027. <small>Ofgem’s 1 January 2027 cap raises the typical gas and electricity bill by 26%.</small>`;
}

function curve(s: Snapshot, range: HistoryRange, archive: Archive | null, embed: boolean) {
  const series = priceSeries(s, range, archive);
  const status = priceStatus(s);
  const first = series.points[0];
  const coverage =
    !archive && range !== "24h"
      ? "Archive unavailable. Showing recent prices only."
      : coverageHint(s.at, series.points.at(-1)?.start, series.points.length, series.periods);
  const historyNote =
    range !== "24h" && archive && first && Date.parse(first.start) > series.start
      ? "Prices in this range start on " +
        new Date(first.start).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) +
        "."
      : "";
  const negatives = series.points.filter((p) => p.penceKwh < 0);
  const low = Math.min(...negatives.map((p) => p.penceKwh));
  const rows = series.points
    .toReversed()
    .map(
      (p) =>
        `<tr data-slot="${(Date.parse(p.start) - series.start) / halfHour}" data-gbp="${price(p.gbpMwh)}" data-pence="${price(p.penceKwh, true)}"><td><time datetime="${p.start}">${stampDate(p.start)}</time></td><td>${price(p.gbpMwh)}</td><td>${price(p.penceKwh)}</td></tr>`,
    )
    .join("");
  return `<section class="prices"><div class="heading"><h2>GB wholesale price</h2>
    <div class="switch"><button aria-label="Price chart" aria-pressed="true" data-view="graph">Chart</button><button aria-label="Price table" aria-pressed="false" data-view="table">Table</button></div></div>
    <div id="quote"><div class="quote"><data>${price(s.price)}<small>p/kWh</small></data>
      <p>${s.price === null ? "Current price unavailable." : s.price < 0 ? "<strong>Negative wholesale price</strong>." : "Wholesale only."} ${s.capExpired ? capExpiry : "The cap includes network and other costs."}</p></div>
      <div id="status" class="${status === "Delayed" ? "delayed" : ""}" data-at="${s.at}"><strong>${status}</strong><span class="source">Elexon, ${s.current ? `<time datetime="${s.current.start}" title="${stamp(s.current.start, s)}">${settlement(s.current.start, s.at)}</time>` : "unavailable"}</span></div></div>
    <div id="offline" role="status"></div>
    <div class="range"><nav aria-label="Price range">${Object.keys(periods)
      .map((r) => `<a href="?range=${r}"${r === range ? ' aria-current="page"' : ""}>${r}</a>`)
      .join("")}</nav>
    <div id="coverage">${coverage}${historyNote ? `<span>${historyNote}</span>` : ""}</div></div>
    <div class="graph">${chart(s, false, series)}</div>
    <div class="table" tabindex="0"><table aria-label="Elexon BMRS wholesale settlements"><caption id="row-count">${series.points.length} ${series.points.length === 1 ? "half-hour" : "half-hours"}, newest first</caption><thead><tr><th>Time UTC</th><th>£/MWh</th><th>p/kWh</th></tr></thead><tbody id="settlements">${rows || '<tr><td colspan="3">No prices in this range</td></tr>'}</tbody></table></div>
    <div id="negative">${negatives.length ? `<span>${negatives.length} negative ${negatives.length === 1 ? "half-hour" : "half-hours"}, low of <data>${price(low)}<small> p/kWh</small></data></span>` : ""}</div>
    <div class="cap"><span id="bill">${s.capExpired || embed ? "Jan–Mar 2027. " : ""}Typical gas and electricity bill <data>£2,166<small>/yr</small></data>, up <data>${embed ? "26<small>%</small>" : "£443"}</data> from <data>£1,723</data> in Oct–Dec 2026</span>
    <div class="secondary"><button data-open="about">About the price cap ${icon("info")}</button>${embed ? '<a class="link" href="/" target="_blank" rel="noopener">Open full dashboard</a>' : shareButtons}</div></div>
  </section>`;
}
const shareButtons = `<button data-open="exports">${icon("download")}<span>Export</span></button><button data-open="share">${icon("share")}<span>Share card</span></button>`;
function region() {
  return `<section class="region"><div class="heading"><h2>Regional price cap</h2></div>
    <search><form id="lookup" action="/api/regional" aria-label="Postcode lookup"><label for="postcode">Enter your GB postcode (e.g. SW1A or SW1A 1AA)</label>
    <input id="postcode" name="postcode" autocomplete="postal-code" autocapitalize="characters" spellcheck="false" required pattern="${postcodePattern.source}"><button aria-label="Look up postcode">Look up</button></form></search>
    <div id="lookup-status" role="status"></div><div id="local"></div>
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
      `<p>Download the last 24 hours of wholesale prices and the latest fuel mix.</p><div class="buttons"><a class="button" href="/api/export.csv" download>${icon("download")}CSV</a><a class="button" href="/api/export.json" download>${icon("download")}JSON</a></div>
    ${pro ? '<h3>Full settlement archive</h3><div class="buttons"><a class="button" href="/api/pro/export.csv" download>History CSV</a><a class="button" href="/api/pro/export.json" download>History JSON</a></div>' : ""}
    <h3>Journalist embed</h3><label>Live iframe<textarea id="frame" readonly rows="7" wrap="soft">&lt;iframe title="GB electricity grid" src="${origin}${embedPath}" width="100%" height="1640"&gt;&lt;/iframe&gt;</textarea></label><div class="embed-tools"><button id="copy-code">${icon("copy")}Copy embed code</button><a href="${embedPath}">Preview embed</a></div><p role="status" id="copied"></p>`,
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
    <div class="market">${curve(s, range, archive, embed)}<div id="farms">${renderToString(WindFarms({ s }))}</div></div>
    <div class="generation"><div>${embed ? "" : region()}${constraints(s)}</div>${mix(s)}</div></main>
    ${dialog("about", "What the cap means", `<p>Ofgem's average Direct Debit electricity rate for January to March 2027 is ${s.cap}p/kWh. The typical gas and electricity bill rises £443 a year from £1,723 to £2,166, up 26%. Wholesale energy accounts for about £1,216 of that bill, or 56%.</p><p>The chart compares this retail rate with the half-hourly APXMIDP wholesale price from Elexon BMRS. The gap does not measure household savings. Retail prices include network costs, tax and other charges.</p><p>NESO Carbon Intensity rates the grid for each half-hour. We count positive generation and imports. To estimate power held back, we compare Elexon’s accepted instructions (BOALF) with generators’ notified output plans (PN). We count reductions for wind units with a system operator flag. We estimate available wind by adding the average reduction to the latest wind output. The hourly value uses the latest wholesale price. Actual payments can differ.</p><p>Times show the start of each settlement period in UTC.</p><a href="${source}">Ofgem unit rates ${icon("diagonal")}</a>`)}
    ${dialog("actions", "Technical log", technicalLog(s))}
    ${embed ? "" : tools(live, threshold, range)}`;
  return documentHtml(
    {
      title: "CapShock Live, GB wholesale electricity and fuel mix",
      description:
        "Follow half-hourly GB wholesale electricity prices, the January 2027 Ofgem cap, generation and grid bottlenecks.",
      modified: pageModified(home, s, archive),
      trail: [home],
      readings: [{ name: "January 2027 electricity cap", value: s.cap, unitText: "p/kWh" }, ...wholesaleReadings(s)],
    },
    raw(content),
    embed
      ? { embed }
      : {
          dashboard: {
            headline: headline(s),
            actions: `${shareButtons}<button class="primary" data-open="alerts">${threshold === undefined ? "Join alert waitlist" : "Price alerts"}</button>`,
          },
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
type HeadlineToken = { text: string; tone: "below" | "above" | null; suffix: string };

const stripTags = (html: string) => html.replaceAll(/<[^>]+>/g, "");

function tokenizeHeadline(html: string): HeadlineToken[] {
  const tokens: HeadlineToken[] = [];
  const pattern = /<(strong|data)(?:\s+class="(below|above)")?>([\s\S]*?)<\/\1>/g;
  let cursor = 0;
  const pushWords = (chunk: string) => {
    for (const word of stripTags(chunk).trim().split(/\s+/)) {
      if (word) tokens.push({ text: word, tone: null, suffix: "" });
    }
  };
  for (const match of html.matchAll(pattern)) {
    const start = match.index;
    const tag = match[1];
    const tone: HeadlineToken["tone"] = tag === "strong" ? (match[2] === "below" ? "below" : "above") : null;
    pushWords(html.slice(cursor, start));
    const inner = stripTags(match[3] ?? "").trim();
    const after = html.slice(start + match[0].length);
    const punct = /^[,.;:!?]+/.exec(after)?.[0] ?? "";
    if (inner) {
      tokens.push(tone ? { text: inner, tone, suffix: punct } : { text: inner + punct, tone: null, suffix: "" });
    } else if (punct) {
      pushWords(punct);
    }
    cursor = start + match[0].length + punct.length;
  }
  pushWords(html.slice(cursor));
  return tokens;
}

function wrapTokens(tokens: HeadlineToken[], maxChars: number): HeadlineToken[][] {
  const lines: HeadlineToken[][] = [];
  let line: HeadlineToken[] = [];
  let width = 0;
  for (const token of tokens) {
    const len = token.text.length + token.suffix.length;
    if (line.length > 0 && width + 1 + len > maxChars) {
      lines.push(line);
      line = [token];
      width = len;
    } else {
      width += (line.length > 0 ? 1 : 0) + len;
      line.push(token);
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function renderHeadlineLine(tokens: HeadlineToken[]) {
  const parts: string[] = [];
  let plain = "";
  const flushPlain = () => {
    if (!plain) return;
    parts.push(escape(plain));
    plain = "";
  };
  for (const token of tokens) {
    const space = parts.length > 0 || plain ? " " : "";
    if (token.tone) {
      if (space) plain += space;
      flushPlain();
      const fill = token.tone === "below" ? "#43e6ac" : "#ffc263";
      parts.push(`<tspan fill="${fill}" font-weight="600">${escape(token.text)}</tspan>`);
      if (token.suffix) plain = token.suffix;
    } else {
      plain += space + token.text;
    }
  }
  flushPlain();
  return parts.join("");
}

function cardHeadline(s: Snapshot) {
  const html = headline(s);
  const smallMatch = /<small>([\s\S]*?)<\/small>/.exec(html);
  const leadHtml = (smallMatch ? html.replace(smallMatch[0], "") : html).trim();
  const noteHtml = smallMatch?.[1]?.trim() ?? "";
  const leadLines = wrapTokens(tokenizeHeadline(leadHtml), 94);
  const noteLines = noteHtml ? wrapTokens(tokenizeHeadline(noteHtml), 112) : [];
  const startY = 94;
  const leadStep = 26;
  const noteStep = 22;
  const tspans: string[] = [];
  let y = startY;
  for (const [i, line] of leadLines.entries()) {
    const dy = i === 0 ? "" : ` dy="${leadStep}"`;
    if (i > 0) y += leadStep;
    tspans.push(`<tspan x="70"${dy}>${renderHeadlineLine(line)}</tspan>`);
  }
  for (const [i, line] of noteLines.entries()) {
    const step = i === 0 ? 24 : noteStep;
    y += step;
    tspans.push(
      `<tspan x="70" dy="${step}" font-size="16" font-weight="400" fill="#b2b7ba">${renderHeadlineLine(line)}</tspan>`,
    );
  }
  return {
    svg: `<text x="70" y="${startY}" font-size="19" font-weight="500">${tspans.join(" ")}</text>`,
    bottom: y + 5,
  };
}

export function card(s: Snapshot) {
  const wind = windSummary(s);
  const quote = price(s.price);
  const series = priceSeries(s, "24h", null);
  const until = series.start + series.periods * halfHour;
  const head = cardHeadline(s);
  const ruleY = head.bottom + 14;
  const metricsTop = ruleY + 14;
  const chartTop = metricsTop + 116;
  const chartBottom = 502;
  const chartHeight = Math.max(150, chartBottom - chartTop);
  const facts = [
    ["Wind", s.fuel?.mix[0] ? `${s.fuel.mix[0].percent.toFixed(1)}%` : "—", "Elexon BMRS", stamp(s.fuel?.time, s)],
    [
      "Wind held back",
      wind.gw === null ? "—" : `${escape(wind.display)} GW`,
      wind.partial && wind.gw !== null ? "Elexon, partial" : "Elexon BMRS",
      s.turnDown ? time(s.turnDown.from) + "–" + time(s.turnDown.to) + " UTC" : "Unavailable",
    ],
    ["Carbon", s.carbon ? `${s.carbon.actual} gCO₂/kWh` : "—", "NESO Carbon Intensity", stamp(s.carbon?.time, s)],
  ] as const;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
    <rect width="1200" height="675" fill="#090c11"/><g fill="#f5f6f7" font-family="Instrument Sans,Arial,sans-serif">
    <g transform="translate(67 28)">${logo}</g><text x="110" y="57" font-size="32" font-weight="bold">CapShock Live</text>
    <text x="1125" y="56" font-family="Paper Mono,monospace" font-size="20" fill="#b2b7ba" text-anchor="end">${utcDate(s.at)}  ${time(s.at)} UTC</text>
    ${head.svg}
    <line x1="70" y1="${ruleY}" x2="1125" y2="${ruleY}" stroke="#323437"/>
    <g font-family="Paper Mono,monospace">
    <text x="64" y="${metricsTop + 56}"><tspan font-size="${Math.min(60, Math.floor(300 / quote.length))}" font-weight="500">${quote}<tspan font-size="24" font-weight="400"> p/kWh</tspan></tspan><tspan dx="24" font-size="26" font-weight="600" font-family="Instrument Sans,Arial,sans-serif">Wholesale only</tspan></text>
    <text x="70" y="${metricsTop + 91}" font-size="20" fill="#b2b7ba">${s.price === null ? "Price unavailable" : s.price < 0 ? "Negative price" : "GB electricity"}</text>
    ${facts
      .map(
        ([label, value, provider, at], i) => `<g transform="translate(${672 + i * 224} 0)" text-anchor="end">
      <text y="${metricsTop + 14}" font-size="17" font-family="Instrument Sans,Arial,sans-serif">${label}</text>
      <text y="${metricsTop + 44}" font-size="24" font-weight="500">${value}</text><g font-size="15" fill="#b2b7ba">
      <text y="${metricsTop + 69}">${provider}</text><text y="${metricsTop + 91}">${at}</text></g></g>`,
      )
      .join("")}
    ${chart(s, { y: chartTop, height: chartHeight }, series)}
    <text x="600" y="532" font-size="18" text-anchor="middle" fill="#b2b7ba">Elexon BMRS    ${s.current ? settlement(s.current.start, s.at) : "Unavailable"}</text><text x="70" y="532" font-size="18">${stampDate(iso(series.start))}</text><text x="1125" y="532" text-anchor="end" font-size="18">${stampDate(iso(until))}</text></g>
    ${credits.map((c, i) => `<text x="70" y="${576 + i * 28}" font-size="17" fill="#b2b7ba">${c}</text>`).join("")}</g></svg>`;
}
