import { guides, llms, robots, sitemap } from "./discovery.ts";
import { feedbackPage, guide, notFound } from "./guides.tsx";
import { postcodePattern, emailPattern } from "./inputs.ts";
import { collectArchive, csv, object, snapshot } from "./data.ts";
import { ogPng } from "./og.ts";
import { card, page } from "./view.ts";

import { history } from "./archive.ts";
import { checkout, entitlement, isLiveStripe, proStatus, webhook } from "./stripe.ts";
import { regional } from "./rates.ts";
import { error, rawBody } from "./http.ts";
import { exportArchive, saveAlert } from "./pro.ts";

const feedbackHtml = (state: { sent?: boolean; error?: string } = {}, status = 200) =>
  html(feedbackPage(state), false, status, "same-origin");

async function feedback(req: Request, env: Env) {
  const url = new URL(req.url);
  if (req.method !== "POST") return feedbackHtml({ sent: url.searchParams.get("sent") === "1" });
  if (req.headers.has("origin") && req.headers.get("origin") !== url.origin)
    return feedbackHtml({ error: "Use this site's form." }, 403);
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded") && !type.startsWith("application/json"))
    return feedbackHtml({ error: "Send the feedback form." }, 415);
  const raw = await rawBody(req, 16_384);
  if (typeof raw !== "string") return feedbackHtml({ error: "We couldn't read that message. Try again." }, raw.status);
  let message = "";
  try {
    if (type.startsWith("application/json")) {
      const body: unknown = JSON.parse(raw);
      if (object(body) && typeof body["message"] === "string") message = body["message"].trim();
    } else {
      message = (new URLSearchParams(raw).get("message") ?? "").trim();
    }
  } catch {
    return feedbackHtml({ error: "Invalid feedback message." }, 400);
  }
  if (!message || message.length > 4000)
    return feedbackHtml(
      { error: message ? "Keep your feedback under 4,000 characters." : "Enter a feedback message." },
      400,
    );
  try {
    const result = await env.ALERTS.prepare("INSERT INTO feedback_messages (message) VALUES (?)").bind(message).run();
    if (result.success) return feedbackHtml({ sent: true });
  } catch {
    /* A missing binding or migration must never pretend feedback was saved. */
  }
  return feedbackHtml({ error: "We couldn't save your feedback. Try again later." }, 503);
}

async function submit(req: Request, env: Env, path: string) {
  const origin = new URL(req.url).origin;
  if (req.headers.has("origin") && req.headers.get("origin") !== origin) return error("Use this site's form.", 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return error("Send JSON.", 415);
  const raw = await rawBody(req, 2048);
  if (typeof raw !== "string") return raw;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return error("Invalid JSON.", 400);
  }
  if (!object(body)) return error("Invalid request.", 400);
  if (path === "/api/alerts") {
    const value = body["email"];
    const email = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!emailPattern.test(email)) return error("Enter a valid email address.", 400);
    try {
      const result = await env.ALERTS.prepare(
        "INSERT INTO alert_signups (email) VALUES (?) ON CONFLICT(email) DO NOTHING",
      )
        .bind(email)
        .run();
      if (result.success) return Response.json({ ok: true });
    } catch {
      /* A missing binding or migration must never look like a signup. */
    }
    return error("We couldn't save your email. Try again later.", 503);
  }
  if (path === "/api/pro/alert") return saveAlert(req, env, body["below"]);
  return checkout(origin, body["plan"], env);
}

export default {
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    await collectArchive(env.ALERTS, controller.scheduledTime);
  },
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/api/stripe/webhook") return req.method === "POST" ? webhook(req, env) : error("Use POST.", 405);
    if (path === "/api/alerts" || path === "/api/checkout" || path === "/api/pro/alert") {
      return req.method === "POST" ? submit(req, env, path) : error("Use POST.", 405);
    }
    if (path === "/feedback") {
      if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") return error("Use GET or POST.", 405);
      return feedback(req, env);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return error("Use GET.", 405);
    if (path === "/api/pro/status") return proStatus(req, env);
    if (path === "/api/pro/export.csv" || path === "/api/pro/export.json")
      return exportArchive(req, env, path.endsWith(".json"));
    if (path === "/health") return Response.json({ ok: true, service: "capshock-live" });
    if (path === "/api/regional") {
      const code = postcodePattern.exec(url.searchParams.get("postcode")?.trim() ?? "")?.[1]?.toUpperCase();
      if (!code) return error("Enter a postcode such as SW1A or SW1A 1AA.", 400);
      const excluded: Record<string, string> = {
        BT: "in Northern Ireland",
        IM: "on the Isle of Man",
        JE: "in Jersey",
        GY: "in Guernsey",
      };
      const place = excluded[code.slice(0, 2)];
      if (place)
        return Response.json(
          {
            error: `The Ofgem price cap does not apply ${place}. It covers England, Scotland and Wales only.`,
            ...(code.startsWith("BT") && { regulatorUrl: "https://www.uregni.gov.uk/" }),
          },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      const area = await regional(code);
      if (area === "unrecognised") return error("Postcode not recognised. Check the postcode and try again.", 404);
      return area ? Response.json(area) : error("Regional data is unavailable. Try again later.", 503);
    }
    if (path === "/og.png") {
      const png = ogPng();
      return new Response(req.method === "HEAD" ? null : png, {
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(png.byteLength),
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (path === "/robots.txt") return new Response(robots);
    if (path === "/llms.txt") return new Response(llms);
    if (path === "/sitemap.xml") {
      try {
        const [s, archive] = await Promise.all([
          snapshot(url.origin, ctx, env.ALERTS),
          env.ALERTS ? history(env.ALERTS, "24h", Date.now()).catch(() => null) : null,
        ]);
        return new Response(sitemap(s, archive), {
          headers: { "Content-Type": "application/xml; charset=utf-8" },
        });
      } catch {
        return error("Sitemap temporarily unavailable.", 503);
      }
    }
    const api = path === "/api" || path.startsWith("/api/");
    const canonical = path.toLowerCase().replace(/\/$/, "");
    const route = guides.get(canonical);
    if ((route || canonical === "/embed") && canonical !== path) {
      url.pathname = canonical;
      return Response.redirect(url.href, 301);
    }
    if (route) return html(guide(route, await snapshot(url.origin, ctx, env.ALERTS)));
    const dashboard = path === "/" || path === "/embed";
    if (!dashboard && !api) return html(notFound(/^\/region(?:\/|$)/i.test(path)), false, 404);
    const requested = url.searchParams.get("range") ?? "24h";
    const range = requested === "7d" || requested === "30d" ? requested : "24h";
    if (api && requested !== range) return error("Choose 24h, 7d or 30d.", 400);
    if (path === "/api/history") {
      try {
        return Response.json(await history(env.ALERTS, range, Date.now()));
      } catch {
        return error("The settlement archive is unavailable. Try again later.", 503);
      }
    }
    if (!["/", "/embed", "/api/snapshot", "/api/export.json", "/api/export.csv", "/api/card.svg"].includes(path))
      return error("Not found.", 404);
    const [s, archive, active] = await Promise.all([
      snapshot(url.origin, ctx, env.ALERTS),
      dashboard && env.ALERTS ? history(env.ALERTS, range, Date.now()).catch(() => null) : null,
      path === "/" ? entitlement(req, env) : null,
    ]);
    switch (path) {
      case "/api/snapshot":
        return Response.json(s);
      case "/api/export.json":
        return Response.json(s, { headers: { "Content-Disposition": "attachment; filename=capshock.json" } });
      case "/api/export.csv":
        return new Response(csv(s), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": "attachment; filename=capshock.csv",
          },
        });
      case "/api/card.svg":
        return new Response(card(s), {
          headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Content-Security-Policy": "default-src 'none'" },
        });
      default: {
        const embed = path === "/embed";
        return html(page(s, embed, range, archive, isLiveStripe(env), active?.alert_below), embed);
      }
    }
  },
} satisfies ExportedHandler<Env>;

function html(body: string, embed = false, status = 200, referrerPolicy = "no-referrer") {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": referrerPolicy,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors " +
        (embed ? "*" : "'none'"),
    },
  });
}
