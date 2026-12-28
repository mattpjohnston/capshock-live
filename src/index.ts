import { csv, lookup, object, snapshot } from "./data.ts";
import { ogPng } from "./og.ts";
import { card, page } from "./view.ts";

const error = (message: string, status: number) => Response.json({ error: message }, { status });
async function submit(req: Request, env: Env, path: string) {
  const origin = new URL(req.url).origin;
  if (req.headers.has("origin") && req.headers.get("origin") !== origin) return error("Use this site's form.", 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return error("Send JSON.", 415);
  const length = Number(req.headers.get("content-length"));
  if (length > 2048) return error("Request too large.", 413);
  let body: unknown;
  try {
    const reader = req.body?.getReader();
    if (!reader) return error("Missing request.", 400);
    const buffer = new Uint8Array(2048);
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > buffer.length) {
        await reader.cancel();
        return error("Request too large.", 413);
      }
      buffer.set(chunk.value, size);
      size += chunk.value.length;
    }
    body = JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
  } catch {
    return error("Invalid JSON.", 400);
  }
  if (!object(body)) return error("Invalid request.", 400);
  if (path === "/api/alerts") {
    const value = body["email"];
    const email = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email))
      return error("Enter a valid email address.", 400);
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
  const plan = body["plan"];
  if (plan !== "monthly" && plan !== "yearly") return error("Choose monthly or yearly.", 400);
  const key = env.STRIPE_TEST_SECRET_KEY;
  if (!key || (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")))
    return error("Stripe test checkout isn't configured. No payment was taken.", 503);
  const yearly = plan === "yearly";
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => String.fromCharCode(97 + (n % 26))).join(
    "",
  );
  const params = new URLSearchParams({
    mode: "subscription",
    integration_identifier: "capshock_" + suffix,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "gbp",
    "line_items[0][price_data][product_data][name]": yearly ? "CapShock Pro Early Pass" : "CapShock Pro",
    "line_items[0][price_data][unit_amount]": yearly ? "1900" : "700",
    "line_items[0][price_data][recurring][interval]": yearly ? "year" : "month",
    success_url: origin + "/?checkout=return",
    cancel_url: origin + "/?checkout=cancel",
  });
  try {
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Stripe-Version": "2026-12-16.endive" },
      body: params,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const session = await response.json();
    if (
      response.ok &&
      object(session) &&
      session["livemode"] === false &&
      typeof session["url"] === "string" &&
      new URL(session["url"]).origin === "https://checkout.stripe.com"
    ) {
      return Response.json({ url: session["url"] });
    }
  } catch {
    /* Keep Stripe errors and request details private. */
  }
  return error("Stripe test checkout is unavailable. Try again later.", 502);
}
export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/api/alerts" || path === "/api/checkout") {
      return req.method === "POST" ? submit(req, env, path) : error("Use POST.", 405);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return error("Use GET.", 405);
    if (path === "/health") return Response.json({ ok: true, service: "capshock-live" });
    if (path === "/api/regional") {
      const code = url.searchParams.get("postcode")?.trim().toUpperCase() ?? "";
      if (!/^[A-Z]{1,2}\d[\dA-Z]?$/.test(code))
        return error("Enter just the first part of a postcode, such as EH1.", 400);
      if (code.startsWith("BT")) return error("NESO covers Great Britain. Northern Ireland uses a separate grid.", 404);
      const area = await lookup(code);
      return area ? Response.json(area) : error("No regional data available. Check the postcode or try later.", 503);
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
    if (!["/", "/embed", "/api/snapshot", "/api/export.json", "/api/export.csv", "/api/card.svg"].includes(path))
      return error("Not found.", 404);
    const s = await snapshot(url.origin, ctx);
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
        return new Response(page(s, embed), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy":
              "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors " +
              (embed ? "*" : "'none'"),
          },
        });
      }
    }
  },
} satisfies ExportedHandler<Env>;
