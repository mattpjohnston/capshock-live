import { january, regionalCaps } from "./rates.ts";

export const origin = "https://capshock-live.matthewjohnston89.workers.dev";
export const home = { path: "/", name: "Live dashboard" };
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

export async function sitemap(db: D1Database | undefined) {
  const updated = await db?.prepare("SELECT MAX(updated_at) AS latest FROM settlement_periods").first<string>("latest");
  const lastmod = new Date(updated ?? Date.now()).toISOString();
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    pages
      .map(({ path }) => "<url><loc>" + origin + path + "</loc><lastmod>" + lastmod + "</lastmod></url>")
      .join("\n") +
    "\n</urlset>\n"
  );
}
