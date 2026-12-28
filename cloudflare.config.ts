import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: "capshock-live",
    compatibilityDate: "2026-12-28",
    entrypoint,
    triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
    env: {
      ALERTS: bindings.d1(
        mode === "development" ? { id: "00000000-0000-4000-8000-000000000001" } : { name: "capshock-alerts" },
      ),
      // cf treats every declared secret as required. Staging can run without live credentials.
      ...(mode === "live" && { STRIPE_SECRET_KEY: bindings.secret() }),
      ...(mode !== "live" && { STRIPE_TEST_SECRET_KEY: bindings.secret() }),
      ...(["live", "sandbox", "development"].includes(mode ?? "") && { STRIPE_WEBHOOK_SECRET: bindings.secret() }),
    },
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
      issues: { enabled: true },
    },
  },
}));
