import { object } from "./data.ts";
import { error, rawBody } from "./http.ts";

const plans = {
  monthly: { amount: 700, interval: "month", product: "CapShock Pro" },
  yearly: { amount: 1900, interval: "year", product: "CapShock Pro Early Pass" },
} as const;
type Plan = keyof typeof plans;
type Mode = "test" | "live";

const app = "capshock-live";
const proCookie = "capshock_pro";
const noStore = { "Cache-Control": "no-store" };
const received = () => Response.json({ received: true });
const bytes = new TextEncoder();
const tokenPattern = /^[0-9a-f]{64}$/;

function isPlan(value: unknown): value is Plan {
  return value === "monthly" || value === "yearly";
}

function stripeKey(env: Env): { key: string; mode: Mode } | null {
  if (env.STRIPE_SECRET_KEY) {
    const key = env.STRIPE_SECRET_KEY;
    if (/^(?:sk|rk)_live_.+/.test(key)) return { key, mode: "live" };
    return /^(?:sk|rk)_test_.+/.test(key) ? { key, mode: "test" } : null;
  }
  const key = env.STRIPE_TEST_SECRET_KEY;
  return key && /^(?:sk|rk)_test_.+/.test(key) ? { key, mode: "test" } : null;
}

export function isLiveStripe(env: Env): boolean {
  return stripeKey(env)?.mode === "live";
}

function isSessionId(value: unknown, mode: Mode): value is string {
  return typeof value === "string" && value.startsWith("cs_" + mode + "_") && /^[a-zA-Z0-9_]{12,255}$/.test(value);
}

function cookie(req: Request, name: string) {
  return req.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + "="))
    ?.slice(name.length + 1);
}

function setCookie(url: string, name: string, value: string, maxAge: number) {
  return (
    name +
    "=" +
    value +
    "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
    maxAge +
    (new URL(url).protocol === "https:" ? "; Secure" : "")
  );
}

const newToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
export async function checkout(origin: string, plan: unknown, env: Env): Promise<Response> {
  if (!isPlan(plan)) return error("Choose monthly or yearly.", 400);
  const stripe = stripeKey(env);
  if (!stripe) return error("Stripe test checkout isn't configured. No payment was taken.", 503);
  if (stripe.mode === "live" && (!env.STRIPE_WEBHOOK_SECRET || !env.ALERTS)) {
    return error("Pro checkout is unavailable. No payment was taken.", 503);
  }
  if (stripe.mode === "live") {
    try {
      await env.ALERTS.prepare(
        "SELECT 1 FROM pro_entitlements WHERE status = 'active' AND EXISTS (SELECT 1 FROM stripe_cancelled_subscriptions) LIMIT 1",
      ).first();
    } catch {
      return error("Pro checkout is unavailable. No payment was taken.", 503);
    }
  }
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => String.fromCharCode(97 + (n % 26))).join(
    "",
  );
  const { amount, interval, product } = plans[plan];
  const params = new URLSearchParams({
    mode: "subscription",
    "adaptive_pricing[enabled]": "false",
    integration_identifier: "capshock_" + suffix,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "gbp",
    "line_items[0][price_data][product_data][name]": product,
    "line_items[0][price_data][unit_amount]": String(amount),
    "line_items[0][price_data][recurring][interval]": interval,
    "metadata[app]": app,
    "metadata[plan]": plan,
    "subscription_data[metadata][app]": app,
    success_url: origin + "/?pro_session={CHECKOUT_SESSION_ID}",
    cancel_url: origin + "/?checkout=cancelled",
  });
  try {
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: "Bearer " + stripe.key, "Stripe-Version": "2026-12-16.endive" },
      body: params,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const session: unknown = await response.json();
    if (
      response.ok &&
      object(session) &&
      session["livemode"] === (stripe.mode === "live") &&
      isSessionId(session["id"], stripe.mode) &&
      typeof session["url"] === "string" &&
      new URL(session["url"]).origin === "https://checkout.stripe.com" &&
      new URL(session["url"]).pathname.endsWith("/" + session["id"])
    ) {
      return Response.json({ url: session["url"] }, { headers: noStore });
    }
  } catch {
    // Stripe responses can contain account details.
  }
  return error("Stripe " + (stripe.mode === "test" ? "test " : "") + "checkout is unavailable. Try again later.", 502);
}

async function validSignature(header: string, body: string, secret: string) {
  const fields = header.split(",").map((field) => field.trim());
  const times = fields.filter((field) => /^t=\d{1,12}$/.test(field));
  const timestamp = times[0]?.slice(2);
  if (times.length !== 1 || !timestamp || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) {
    return false;
  }
  const signatures = fields.filter((field) => /^v1=[0-9a-f]{64}$/.test(field));
  if (!signatures.length) return false;
  const signed = bytes.encode(timestamp + "." + body);
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  for (const signature of signatures) {
    if (
      await crypto.subtle.verify(
        "HMAC",
        key,
        Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(signature.slice(i * 2 + 3, i * 2 + 5), 16)),
        signed,
      )
    )
      return true;
  }
  return false;
}

const identifier = (value: unknown, prefix: string): value is string =>
  typeof value === "string" && value.startsWith(prefix) && value.length <= 255 && /^[a-zA-Z0-9_]+$/.test(value);

export async function webhook(req: Request, env: Env): Promise<Response> {
  const header = req.headers.get("stripe-signature");
  if (!header) return error("Invalid Stripe signature.", 400);
  const stripe = stripeKey(env);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return error("Stripe webhook isn't configured.", 503);
  const body = await rawBody(req, 64 * 1024);
  if (body instanceof Response) return body;
  if (!(await validSignature(header, body, secret))) return error("Invalid Stripe signature.", 400);

  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return error("Invalid Stripe event.", 400);
  }
  if (!object(event) || typeof event["type"] !== "string") return error("Invalid Stripe event.", 400);
  if (event["livemode"] !== (stripe.mode === "live")) return error("Stripe event mode doesn't match this site.", 400);
  const data = event["data"];
  const record = object(data) && data["object"];
  if (!object(record)) return error("Invalid Stripe event.", 400);

  try {
    if (event["type"] === "customer.subscription.deleted") {
      if (!object(record["metadata"]) || record["metadata"]["app"] !== app) return received();
      const subscription = record["id"];
      if (!identifier(subscription, "sub_")) return error("Invalid Stripe subscription.", 400);
      const scopedSubscription = stripe.mode + ":" + subscription;
      const results = await env.ALERTS.batch([
        env.ALERTS.prepare(
          "INSERT INTO stripe_cancelled_subscriptions (subscription_id) VALUES (?) ON CONFLICT DO NOTHING",
        ).bind(scopedSubscription),
        env.ALERTS.prepare(
          "UPDATE pro_entitlements SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE stripe_subscription_id = ? AND stripe_session_id GLOB ? AND status != 'cancelled'",
        ).bind(subscription, "cs_" + stripe.mode + "_*"),
      ]);
      return results.every((result) => result.success)
        ? received()
        : error("Couldn't save Pro access. Try again later.", 503);
    }
    if (
      event["type"] !== "checkout.session.completed" &&
      event["type"] !== "checkout.session.async_payment_succeeded"
    ) {
      return received();
    }
    const metadata = record["metadata"];
    if (!object(metadata) || metadata["app"] !== app || record["payment_status"] !== "paid") return received();
    const plan = metadata["plan"];
    const id = record["id"];
    const customer = record["customer"];
    const subscription = record["subscription"];
    const details = record["customer_details"];
    const email = object(details) && details["email"];
    if (
      !isPlan(plan) ||
      !isSessionId(id, stripe.mode) ||
      !identifier(subscription, "sub_") ||
      !identifier(customer, "cus_") ||
      record["livemode"] !== (stripe.mode === "live") ||
      record["mode"] !== "subscription" ||
      record["currency"] !== "gbp" ||
      record["amount_total"] !== plans[plan].amount
    )
      return error("Invalid CapShock Pro session.", 400);

    // Retried events keep the original token. A late completion cannot restore cancelled access.
    const result = await env.ALERTS.prepare(
      `INSERT INTO pro_entitlements
        (stripe_session_id, stripe_customer_id, stripe_subscription_id, email, plan, access_token, status)
        VALUES (?, ?, ?, ?, ?, ?, CASE WHEN EXISTS
          (SELECT 1 FROM stripe_cancelled_subscriptions WHERE subscription_id = ?) THEN 'cancelled' ELSE 'active' END)
        ON CONFLICT(stripe_session_id) DO NOTHING`,
    )
      .bind(
        id,
        customer,
        subscription,
        typeof email === "string" ? email : null,
        plan,
        newToken(),
        stripe.mode + ":" + subscription,
      )
      .run();
    if (result.success) return received();
  } catch {
    // Return a retryable error when the entitlement did not reach storage.
  }
  return error("Couldn't save Pro access. Try again later.", 503);
}

type Entitlement = { id: number; plan: Plan; email: string | null; access_token: string; alert_below: number | null };

async function findActive(req: Request, env: Env, allowQuery = false) {
  const mode = stripeKey(env)?.mode;
  if (!mode) return null;
  const url = new URL(req.url);
  const session = allowQuery ? url.searchParams.get("session_id") : null;
  if (session !== null && !isSessionId(session, mode)) return null;
  const token = (allowQuery ? url.searchParams.get("token") : null) ?? cookie(req, proCookie);
  const statement =
    session !== null
      ? { where: "stripe_session_id = ?", value: session }
      : token && tokenPattern.test(token)
        ? { where: "access_token = ?", value: token }
        : null;
  if (!statement) return null;
  return env.ALERTS.prepare(
    `SELECT id, plan, email, access_token, alert_below FROM pro_entitlements
      WHERE status = 'active' AND stripe_session_id GLOB ? AND ${statement.where}`,
  )
    .bind("cs_" + mode + "_*", statement.value)
    .first<Entitlement>();
}

export async function entitlement(req: Request, env: Env): Promise<Entitlement | null> {
  try {
    return await findActive(req, env);
  } catch {
    return null;
  }
}

export async function proStatus(req: Request, env: Env): Promise<Response> {
  try {
    const active = await findActive(req, env, true);
    if (!active) return Response.json({ active: false }, { headers: noStore });
    return Response.json(
      { active: true, plan: active.plan, email: active.email },
      {
        headers: { ...noStore, "Set-Cookie": setCookie(req.url, proCookie, active.access_token, 30 * 86400) },
      },
    );
  } catch {
    return Response.json({ error: "Pro access is unavailable. Try again later." }, { status: 503, headers: noStore });
  }
}
