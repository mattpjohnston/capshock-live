import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: "capshock-live",
    compatibilityDate: "2026-12-28",
    entrypoint,
    env: {
      ALERTS: bindings.d1(
        mode === "development" ? { id: "00000000-0000-4000-8000-000000000001" } : { name: "capshock-alerts" },
      ),
      STRIPE_TEST_SECRET_KEY: bindings.secret(),
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
  },
}));
