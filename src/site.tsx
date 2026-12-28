import { ogAlt } from "./og.ts";
import type { Child } from "hono/jsx";
import { renderToString } from "hono/jsx/dom/server";
import { raw } from "hono/html";
import { home, hubs, origin } from "./discovery.ts";
import { regionalCaps } from "./rates.ts";

export const credits = [
  "Contains BMRS data © Elexon Limited copyright and database right 2026.",
  "Carbon Intensity data by NESO (CC BY 4.0).",
  "Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).",
];
export const logo = '<path fill="#f5f6f7" d="M18 0 1 21h12L9 34l23-23H19L25 0Z"/>';
const brand = "CapShock Live";
const image = origin + "/og.png";
type Link = { path: string; name: string };
type Page = {
  title: string;
  description: string;
  trail: Link[];
  readings: { name: string; value: number; unitText: string }[];
};
function structured(page: Page, url: string) {
  const publisher = { "@id": origin + "/#publisher" };
  const site = { "@id": origin + "/#site" };
  const data = { "@id": url + "#data" };
  const crumbs = { "@id": url + "#breadcrumbs" };
  const hasTrail = page.trail.length > 1;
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
      mainEntity: data,
      ...(hasTrail ? { breadcrumb: crumbs } : {}),
    },
    {
      "@type": "Dataset",
      ...data,
      name: page.title,
      url,
      description: page.description,
      creator: publisher,
      variableMeasured: page.readings.map((r) => ({ "@type": "PropertyValue", ...r })),
    },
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
function Header({ actions }: { actions: string | undefined }) {
  const mark = (
    <>
      <svg width="24" height="24" viewBox="0 0 32 34" aria-hidden="true">
        {raw(logo)}
      </svg>
      {brand}
    </>
  );
  return actions ? (
    <header>
      <h1 aria-label={brand}>{mark}</h1>
      <p>Live GB wholesale electricity prices and the Ofgem household price cap.</p>
      <nav aria-label="Dashboard actions">{raw(actions)}</nav>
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
          <div>
            <a href="mailto:support@capshock.live">support@capshock.live</a>
          </div>
        </>
      )}
      {credits.map((credit) => (
        <span>{credit}</span>
      ))}
    </footer>
  );
}

export function documentHtml(
  page: Page,
  content: Child,
  options: { actions?: string; embed?: boolean; missing?: boolean } = {},
) {
  const { actions, embed = false, missing = false } = options;
  const path = page.trail.at(-1)?.path ?? "/";
  const url = origin + path;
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
              <meta property="og:image" content={image} />
              <meta property="og:image:width" content="1200" />
              <meta property="og:image:height" content="630" />
              <meta property="og:image:type" content="image/png" />
              <meta property="og:image:alt" content={ogAlt} />
              <meta name="twitter:card" content="summary_large_image" />
              <meta name="twitter:title" content={page.title} />
              <meta name="twitter:description" content={page.description} />
              <meta name="twitter:image" content={image} />
              <meta name="twitter:image:alt" content={ogAlt} />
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
          {(actions || embed) && (
            <>
              <script defer src="/app.js"></script>
              <script defer src="/plot.js"></script>
            </>
          )}
        </head>
        <body class={embed ? "embed" : actions ? "dashboard" : "guide"}>
          <div class="wrap">
            {!embed && <Header actions={actions} />}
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
            <Footer path={path} embed={embed} />
          </div>
        </body>
      </html>,
    )
  );
}
