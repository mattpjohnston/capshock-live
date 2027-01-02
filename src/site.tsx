import { preview } from "./og.ts";
import { logo } from "./icons.ts";
import type { Child } from "hono/jsx";
import { renderToString } from "hono/jsx/dom/server";
import { raw } from "hono/html";
import { bmrs, home, hubs, neso, origin, privacy, retail, terms, wind } from "./discovery.ts";
import { january, locationAttributions, networkCredit, regionalCaps } from "./rates.ts";

export const credits = [
  "Contains BMRS data © Elexon Limited copyright and database right 2026.",
  "Carbon Intensity data by NESO (CC BY 4.0).",
  "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
];
const brand = "CapShock Live";
type Link = { path: string; name: string };
type Page = {
  title: string;
  description: string;
  trail: Link[];
  modified?: string;
  coverage?: string;
  /** Omit on pages that publish no data, so their structured data makes no dataset claim. */
  readings?: { name: string; value: number; unitText: string }[];
};
function structured(page: Page, url: string) {
  const publisher = { "@id": origin + "/#publisher" };
  const site = { "@id": origin + "/#site" };
  const data = { "@id": url + "#data" };
  const crumbs = { "@id": url + "#breadcrumbs" };
  const hasTrail = page.trail.length > 1;
  const { readings } = page;
  const ofgem = "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/";
  const pagePath = page.trail.at(-1)?.path;
  const sources = [
    {
      name: "Elexon BMRS",
      url: bmrs,
      license: "https://www.elexon.co.uk/bsc/data/balancing-mechanism-reporting-agent/copyright-licence-bmrs-data/",
    },
  ];
  if (pagePath !== wind.path) {
    sources.push({ name: "Ofgem energy price cap, January to March 2027", url: january.sourceUrl, license: ofgem });
    if (pagePath !== retail.path)
      sources.push({
        name: "NESO Carbon Intensity",
        url: neso,
        license: "https://creativecommons.org/licenses/by/4.0/",
      });
    if (page.trail.some((link) => link.path === retail.path) || pagePath === home.path)
      sources.push({
        name: "Ofgem energy price cap, October to December 2026",
        url: january.previousSourceUrl,
        license: ofgem,
      });
  }
  const graph = [
    { "@type": "Organization", ...publisher, name: brand, url: origin + "/", email: "support@capshock.live" },
    { "@type": "WebSite", ...site, name: brand, url: origin + "/", publisher },
    {
      "@type": "WebPage",
      "@id": url + "#page",
      url,
      name: page.title,
      description: page.description,
      inLanguage: "en-GB",
      isPartOf: site,
      ...(readings ? { mainEntity: data } : {}),
      dateModified: page.modified,
      ...(hasTrail ? { breadcrumb: crumbs } : {}),
    },
    ...(readings
      ? [
          {
            "@type": "Dataset",
            ...data,
            name: page.title,
            url,
            description: page.description,
            creator: publisher,
            isBasedOn: sources.map((source) => ({ "@type": "Dataset", ...source })),
            license: [...new Set(sources.map((source) => source.license))],
            temporalCoverage: page.coverage ?? "2026-10-01/2027-03-31",
            dateModified: page.modified,
            variableMeasured: readings.map((r) => ({ "@type": "PropertyValue", ...r })),
          },
        ]
      : []),
    ...(hasTrail
      ? [
          {
            "@type": "BreadcrumbList",
            ...crumbs,
            itemListElement: page.trail.map(({ name, path }, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: i ? name : "Home",
              item: origin + path,
            })),
          },
        ]
      : []),
  ];
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c");
}
type Dashboard = { headline: string; actions: string };
function Header({ dashboard }: { dashboard: Dashboard | undefined }) {
  const mark = (
    <>
      <svg width="24" height="24" viewBox="0 0 32 34" aria-hidden="true">
        {raw(logo)}
      </svg>
      {brand}
    </>
  );
  return dashboard ? (
    <header>
      <span class="brand">{mark}</span>
      <h1 id="headline">{raw(dashboard.headline)}</h1>
      <nav aria-label="Dashboard actions">{raw(dashboard.actions)}</nav>
    </header>
  ) : (
    <header class="mast">
      <a href="/">{mark}</a>
      <a href="/">Live dashboard</a>
    </header>
  );
}

function Footer({ path, embed }: { path: string; embed: boolean }) {
  return (
    <footer>
      {!embed && (
        <>
          <nav aria-label="Energy guides">
            {[home, ...hubs].map((link) => (
              <a href={link.path} aria-current={link.path === path ? "page" : undefined}>
                {link.name}
              </a>
            ))}
          </nav>
          <nav class="directory" aria-label="Regional price caps">
            {regionalCaps.map((link) => (
              <a href={link.path} aria-current={link.path === path ? "page" : undefined}>
                {link.name}
              </a>
            ))}
          </nav>
          <nav aria-label="Contact and legal">
            <a href="mailto:support@capshock.live">support@capshock.live</a>
            {[privacy, terms].map((link) => (
              <a href={link.path} aria-current={link.path === path ? "page" : undefined}>
                {link.name}
              </a>
            ))}
          </nav>
        </>
      )}
      {credits.map((credit) => (
        <span>{credit}</span>
      ))}
      {(path === "/" && !embed ? locationAttributions : [networkCredit]).map((credit) => (
        <span>{credit}</span>
      ))}
      <span>Contains public sector information licensed under the Open Government Licence v3.0.</span>
    </footer>
  );
}

export function documentHtml(
  page: Page,
  content: Child,
  options: { dashboard?: Dashboard; embed?: boolean; missing?: boolean } = {},
) {
  const { dashboard, embed = false, missing = false } = options;
  const path = page.trail.at(-1)?.path ?? "/";
  const url = origin + path;
  const { image, alt } = preview(path);
  return (
    "<!doctype html>" +
    renderToString(
      <html lang="en-GB">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{page.title}</title>
          <meta name="description" content={page.description} />
          {missing ? (
            <meta name="robots" content="noindex" />
          ) : (
            <>
              <link rel="canonical" href={url} />
              <meta property="og:title" content={page.title} />
              <meta property="og:description" content={page.description} />
              <meta property="og:type" content="website" />
              <meta property="og:url" content={url} />
              <meta property="og:image" content={origin + image} />
              <meta property="og:image:width" content="1200" />
              <meta property="og:image:height" content="630" />
              <meta property="og:image:type" content="image/png" />
              <meta property="og:image:alt" content={alt} />
              <meta name="twitter:card" content="summary_large_image" />
              <meta name="twitter:title" content={page.title} />
              <meta name="twitter:description" content={page.description} />
              <meta name="twitter:image" content={origin + image} />
              <meta name="twitter:image:alt" content={alt} />
              <script type="application/ld+json">{raw(structured(page, url))}</script>
            </>
          )}
          <link rel="icon" href="/favicon.ico" type="image/x-icon" />
          {["paper", "sans"].map((font) => (
            <link
              rel="preload"
              href={"/fonts/" + font + ".woff2"}
              as="font"
              type="font/woff2"
              crossorigin="anonymous"
            />
          ))}
          <link rel="stylesheet" href="/style.css" />
          {(dashboard || embed) && (
            <>
              <script defer src="/app.js"></script>
              <script defer src="/plot.js"></script>
            </>
          )}
        </head>
        <body class={embed ? "embed" : dashboard ? "dashboard" : "guide"}>
          <div class="wrap">
            {!embed && <Header dashboard={dashboard} />}
            {page.trail.length > 1 && (
              <nav aria-label="Breadcrumb" class="crumbs">
                {page.trail.map((link, i) =>
                  i === page.trail.length - 1 ? (
                    <span aria-current="page">{link.name}</span>
                  ) : (
                    <a href={link.path}>{i ? link.name : "Home"}</a>
                  ),
                )}
              </nav>
            )}
            {content}
            <Footer path={missing ? "" : path} embed={embed} />
          </div>
        </body>
      </html>,
    )
  );
}
