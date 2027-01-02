import { iso, minute, recordedTime, type Archive } from "./archive.ts";
import type { Snapshot } from "./data.ts";
import { january, regionalCaps } from "./rates.ts";

export const origin = "https://capshock-live.matthewjohnston89.workers.dev";
export const home = { path: "/", name: "Live dashboard" } as const;
export const retail = { path: "/ofgem-price-cap-q1-2027", name: "Ofgem price cap Q1 2027" } as const;
export const market = {
  path: "/uk-wholesale-electricity-price-today",
  name: "UK wholesale electricity price today",
} as const;
export const wind = { path: "/gb-wind-curtailment-live", name: "GB wind curtailment live" } as const;
export const hubs = [retail, market, wind];
const guidesList = [...hubs, ...regionalCaps];
const pages = [home, ...guidesList];
export type Guide = (typeof guidesList)[number];
export const guides = new Map(guidesList.map((page) => [page.path, page]));
export const bmrs = "https://bmrs.elexon.co.uk/";
export const neso = "https://carbonintensity.org.uk/";
const agents = [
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
];
export const robots =
  agents.map((agent) => "User-agent: " + agent + "\nAllow: /\n").join("\n") + "\nSitemap: " + origin + "/sitemap.xml\n";
export const llms = [
  "# CapShock Live",
  "",
  "> GB half-hourly wholesale electricity prices, wind curtailment and the January to March 2027 Ofgem retail cap. All settlement times are UTC.",
  "",
  "## Live pages",
  ...pages.map(({ path, name }) => "- [" + name + "](" + origin + path + ")"),
  "",
  "## Data",
  "- [Current snapshot](" + origin + "/api/snapshot)",
  "- [Settlement history](" + origin + "/api/history?range=24h)",
  "- [CSV export](" + origin + "/api/export.csv)",
  "- [JSON export](" + origin + "/api/export.json)",
  "",
  "## Sources",
  "- [Ofgem Q1 2027](" + january.sourceUrl + ")",
  "- [Ofgem Q4 2026](" + january.previousSourceUrl + ")",
  "- [Elexon BMRS](" + bmrs + ")",
  "- [NESO Carbon Intensity](" + neso + ")",
  "",
].join("\n");

// The guides and Q1 tables first appeared on 28 December. A failed feed
// supplies no new evidence of a change, even when the snapshot is fresh.
function latest(...times: (string | null | undefined)[]) {
  return iso(Math.max(Date.parse("2026-12-28"), ...times.filter((value) => value != null).map(Date.parse)));
}

export function pageModified(page: Guide | typeof home, s: Snapshot, archive: Archive | null = null) {
  const priceTime = s.current?.recordedAt;
  if ("nesoId" in page) {
    const forecast = s.regions.find((area) => area.regionid === page.nesoId);
    return latest(priceTime, forecast?.time);
  }
  if (page.path === retail.path) return latest(priceTime);

  // The rolling wind interval is displayed to the minute, even at zero.
  const windEnd = s.turnDown ? iso(Math.floor(Date.parse(s.turnDown.to) / minute) * minute) : undefined;
  if (page.path === wind.path) return latest(windEnd, s.turnDown?.windMwh ? s.fuel?.time : undefined);

  const marketTime = latest(s.rollingPrices.at(-1)?.recordedAt, s.fuel?.time, s.carbon?.time);
  if (page.path === market.path) return marketTime;
  const archivedPrice = archive?.points.findLast((row) => row.price_gbp_mwh !== null);
  const archivedTime = archivedPrice?.recorded_at ? recordedTime(archivedPrice.recorded_at) : undefined;
  return latest(marketTime, archivedTime, windEnd, s.constraints?.[0]?.time);
}

export function sitemap(s: Snapshot, archive: Archive | null) {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    pages
      .map((page) => `<url><loc>${origin}${page.path}</loc><lastmod>${pageModified(page, s, archive)}</lastmod></url>`)
      .join("\n") +
    "\n</urlset>\n"
  );
}
