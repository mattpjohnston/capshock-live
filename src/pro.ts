import { columns, type SettlementPoint } from "./archive.ts";
import { entitlement } from "./stripe.ts";
import { error } from "./http.ts";

export async function saveAlert(req: Request, env: Env, below: unknown) {
  const active = await entitlement(req, env);
  if (!active) return error("Pro access required.", 403);
  if (below !== null && (typeof below !== "number" || !Number.isFinite(below) || Math.abs(below) > 10000))
    return error("Enter a price in p/kWh.", 400);
  try {
    const result = await env.ALERTS.prepare(
      "UPDATE pro_entitlements SET alert_below = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'",
    )
      .bind(below, active.id)
      .run();
    if (result.success && result.meta.changes === 1)
      return Response.json({ below }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Keep the previous watch until storage confirms the change.
  }
  return error("Could not save your price alert. Try again.", 503);
}

export async function exportArchive(req: Request, env: Env, json: boolean) {
  if (!(await entitlement(req, env))) return error("Pro access required.", 403);
  const query = env.ALERTS.prepare(
    `SELECT ${columns.join(",")} FROM settlement_periods WHERE start_time > ? ORDER BY start_time LIMIT 1000`,
  );
  let cursor = "";
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async pull(controller) {
      const { results } = await query.bind(cursor).all<SettlementPoint>();
      const lines = json
        ? results.map((row) => JSON.stringify(row)).join(",")
        : results
            .map(
              (row) =>
                columns.map((key) => (key === "source" ? `"${row[key].replaceAll('"', '""')}"` : row[key])).join(",") +
                "\r\n",
            )
            .join("");
      const prefix = json ? (cursor ? (lines ? "," : "") : "[") : cursor ? "" : columns.join(",") + "\r\n";
      const done = results.length < 1000;
      controller.enqueue(encoder.encode(prefix + lines + (json && done ? "]" : "")));
      if (done) controller.close();
      else cursor = results[results.length - 1]?.start_time ?? cursor;
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": json ? "application/json" : "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=capshock-history." + (json ? "json" : "csv"),
      "Cache-Control": "private, no-store",
    },
  });
}
