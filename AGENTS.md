## How to work

pstack first (poteto-mode, its skills and principles), the craft skills add domain detail inside it, and the repo's AGENTS.md wins over both. Load only the craft skill a task needs: frontend-craft for UI, ts-backend-craft and service-craft for Workers, routes, webhooks, queues and Stripe, sql-craft for schema and data. Load modern-web-guidance at the start of any HTML, CSS or client JS work, and follow its search and retrieve steps before writing that code. Load the matching official Cloudflare skill for Workers or platform work, and use the cloudflare skill when the product is not obvious. Fix the root cause even when it's more invasive. Don't patch the symptom: a bandaid gets copied by the next agent (poteto, 14 Nov 2026, https://x.com/poteto/status/2121646643124809848). Don't add extra layers or abstractions; every changed line traces to the task. A bandaid needs a stated reason in the PR plus a follow-up issue. One supported way to do each task; delete old ways and dead code before adding. Take API details from official Cloudflare and Stripe docs, never memory. Don't upgrade tools during unrelated work.

Read and apply the unslop skill before sharing text a person will read. Include chat, help and errors, documentation, issues, pull requests, commit messages, site copy and release notes. Preserve literal commands and machine-readable output.

- Never run a fast model. Every subagent or Task runs on the parent model (omit `model`, or `inherit-parent`), as `.cursor/rules/pstack-models.mdc` sets. Never pass a slug ending in `-fast`, whatever a skill or playbook default says. Only Matt changes this.

## Tooling

Copy the matching configs from `tooling/<language>/` in mattpjohnston/repo-seed. Warnings are errors in CI.

- TypeScript: oxc (oxfmt + oxlint, type-aware) and strict `tsc` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`). Add `noImplicitReturns`, `noPropertyAccessFromIndexSignature` and `verbatimModuleSyntax` as repo-rules already requires.

## Product & Build Scope — CapShock Live (BP-2027-001)

Build **ONLY Brief #1 (CapShock Live)** from the studio brief (ignore Briefs #2 and #3 in the shared drop-1 candidates file). Ship the **12-hour flash v1** ready for the 1 January 2027 Ofgem +26% price cap shock (£1,723/yr -> £2,166/yr, +£443/yr, wholesale = 56% / £1,216).

### Tooling & Platform Rules
- Package manager: **pnpm** (`pnpm-lock.yaml`, Node 24 LTS). Never commit `package-lock.json`.
- Workers build/types/deploy: use the Cloudflare `cf` CLI (`cloudflare.config.ts`, `cf dev`, `cf build`, `cf deploy`, `cf workers types`, `cf workers secrets`). Never add `wrangler` or `wrangler.jsonc`. Run `pnpm run types` (`cf workers types`) after any binding change; deploy staging preview via `cf deploy` (or `pnpm exec cf deploy`).
- Keep `pnpm run typecheck && pnpm run build && pnpm run test:e2e` AND `npm run typecheck && npm run build && npm run test:e2e` passing with exit 0.
- No paid service beyond Cloudflare Workers Paid and Stripe. No unnecessary runtime dependencies — prefer Web APIs, Workers built-ins, and zero-dependency SVG/HTML/CSS.
- Public pages show only the **CapShock Live** brand and `support@capshock.live`. Never name the owner or describe how the business is run.
- Never mix Stripe test and live mode. Staging preview uses **Stripe test mode only** (`STRIPE_TEST_SECRET_KEY` / `sk_test_...`). If `STRIPE_TEST_SECRET_KEY` is not yet configured in the Worker secret, fail gracefully with a clear non-500 JSON response rather than crashing, and never hardcode any secret or fake payment success.
- No invented numbers, testimonials, or claims. All live telemetry must come from the real verified endpoints (with graceful stale-cache / honest unavailable state if an upstream feed hiccups):
  1. Elexon BMRS `FUELINST`: `https://data.elexon.co.uk/bmrs/api/v1/datasets/FUELINST/stream?format=json`
  2. Elexon BMRS `MID`: `https://data.elexon.co.uk/bmrs/api/v1/datasets/MID/stream?from=<ISO>&to=<ISO>&format=json`
  3. Elexon BMRS `BOALF`: `https://data.elexon.co.uk/bmrs/api/v1/datasets/BOALF/stream?from=<ISO>&to=<ISO>&format=json`
  4. NESO Carbon Intensity: `https://api.carbonintensity.org.uk/intensity`, `https://api.carbonintensity.org.uk/regional`, and `https://api.carbonintensity.org.uk/regional/postcode/<outward>`
- Required public attributions in footer:
  - `Contains BMRS data © Elexon Limited copyright and database right 2026.`
  - `Carbon Intensity data by NESO (CC BY 4.0).`
  - `Ofgem Q1 2027 Energy Price Cap figures (UK Open Government Licence v3.0).`

### Required v1 Features (Zero-Login, Dark-Mode Telemetry Instrument)
1. **Split-Screen Live Instrument (`/`):**
   - Full-bleed dark telemetry screen, zero marketing fluff, zero cookie/signup wall, responsive mobile + desktop.
   - Top bar: live GB wholesale price (`p/kWh`, converted accurately from Elexon `MID` `£/MWh` by `/10`), delta vs. `1 JAN 2027 OFGEM CAP (+26% / £2,166/yr)` reference line, current Wind % share, live `soFlag` Balancing Mechanism constraint count, and live carbon intensity (`gCO2/kWh`).
   - Left panel: **GB Grid Fuel Mix & Curtailment Pulse** (Wind vs. Gas vs. Nuclear vs. Interconnectors + live `soFlag: true` constraint acceptances list).
   - Right panel: **Today's 24h GB Wholesale Price Curve (p/kWh)** plotted in crisp SVG directly against a glowing red horizontal reference line (`1 JAN 2027 OFGEM CAP`). Whenever wholesale is below the cap or negative, highlight in electric green and show the live delta banner (`Wholesale is now X% below the Jan 2027 cap` or `NEGATIVE WHOLESALE`).
   - Instant **UK outward postcode lookup** (e.g. `EH1`, `SW1A`, `M1`, `BT1`) calling `/api/regional?postcode=...` to highlight regional DNO generation mix and intensity.
2. **Shareable Live Card (`/api/card.svg` and one-click Copy/Download Live X Card):**
   - Clean dark-mode SVG card rendered live from current telemetry with product name, live headline and attributions. Desktop and default `/api/card.svg` use a 1200x675 widescreen layout (1200x675 PNG export). Phones (`<= 40rem`) use the 540x780 portrait layout (`/api/card.svg?layout=phone`) with 1080x1560 PNG export.
3. **White-Label Journalist Embed (`/embed`):**
   - Clean chromeless live iframe view suitable for newsrooms & newsletters.
4. **Data Export (`/api/snapshot`, `/api/export.csv`, `/api/export.json`):**
   - Structured JSON and CSV settlement/generation snapshots.
5. **Day-1 Upgrade Hook (`/api/checkout` + Pro modal/drawer):**
   - Stripe Checkout (test mode) for **£7/month** or **£19/year Early Pass — CapShock Pro** (threshold/negative alerts, full CSV/JSON history export, white-label iframe embed) plus free alert signup form (`/api/alerts`).
   - Quiet footer link: `Need a custom live data instrument? Fixed-scope commission` -> `mailto:support@capshock.live`.
6. **Health & E2E Tests:**
   - `/health` returns HTTP 200 JSON `{ ok: true, service: "capshock-live", ... }`.
   - `tests/e2e.test.mjs` exercises the real Worker `fetch` handler (HTML `/`, `/embed`, `/health`, `/api/card.svg`, `/api/snapshot`, `/api/export.csv`, `/api/checkout` validation, attribution presence, and no-owner-name check).

