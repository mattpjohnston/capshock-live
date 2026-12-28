I want you to approach this task with such an elite level of efficiency that it would be physically impossible for me to NOT get the absolute best possible result mankind has ever witnessed. This output should literally be the most impressive thing I’ve ever seen in my life.

## How to work

pstack first (poteto-mode, its skills and principles), the craft skills add domain detail inside it, and the repo's AGENTS.md wins over both. Load only the craft skill a task needs: frontend-craft for UI, ts-backend-craft and service-craft for Workers, routes, webhooks, queues and Stripe, sql-craft for schema and data. Load modern-web-guidance at the start of any HTML, CSS or client JS work, and follow its search and retrieve steps before writing that code. Load the matching official Cloudflare skill for Workers or platform work, and use the cloudflare skill when the product is not obvious. Those official skills live in `.agents/skills/` (linked from `.cursor/skills/`) and are refreshed from upstream main by `.cursor/sync-pstack.sh`, not pinned. Fix the root cause even when it's more invasive. Don't patch the symptom: a bandaid gets copied by the next agent (poteto, 14 Nov 2026, https://x.com/poteto/status/2121646643124809848). Don't add extra layers or abstractions; every changed line traces to the task. A bandaid needs a stated reason in the PR plus a follow-up issue. One supported way to do each task; delete old ways and dead code before adding. Take API details from official Cloudflare and Stripe docs, never memory. Don't upgrade tools during unrelated work.

Read and apply the unslop skill before sharing text a person will read. Include chat, help and errors, documentation, issues, pull requests, commit messages, site copy and release notes. Preserve literal commands and machine-readable output.

- Never run a fast model. Every subagent or Task runs on the parent model (omit `model`, or `inherit-parent`), as `.cursor/rules/pstack-models.mdc` sets. Never pass a slug ending in `-fast`, whatever a skill or playbook default says. Only Matt changes this.
- swarm, arena, interrogate, reflect and the orchestrate and autopilot playbooks are allowed (Matt, 18 Nov 2026 00:03 GMT, dr eggbot chat, word for word: "yes, lift the heavy skills ban, keep the subagent cap"). poteto-mode picks them itself when the task needs them; don't strip them from its plan. No count cap of our own (Matt, 19 Nov 2026 18:49 GMT, factory chat, picked: "use pstack's own default cap"): pstack sets no fixed number, so swarm, arena and the rest size their own fan-out. Still default to one agent and fan out only for truly independent parts (standard.md, "One agent by default"), and spawn nothing new once the 5-hour usage window is 80% used. Only Matt changes this line.

## Quality and craft

Apply [Mitchell Hashimoto's point about shipping speed](https://x.com/mitchellh/status/2133971092725518692) to every project and venture, existing or new. When time is short, cut scope or move the date. Never lower the standard to hit it.

- Before building, name the smallest useful outcome and the failure that would most damage trust. Agree on what would demonstrate both success and safe recovery.
- Use the finished work as its intended audience would, through the real entry point. Try the failure too. Check the details people encounter, including defaults, wording, accessibility, responsiveness and what happens to their work after an interruption. Fix rough edges in the changed path before calling it done.
- Keep the implementation as simple as the behaviour allows. Automate repeatable checks. Use judgement for the rest and record what you actually observed. A green build alone cannot establish that the experience is good or a claim is true.
- Label experiments and unverified claims. If a material defect or missing evidence undermines the promise, narrow the promise or hold the release. State the gap and the next check. Stop when the work meets the agreed standard. Do not add ceremony or unrelated polish.
- Scrutinise every project and venture (existing or new) across eight axes before calling it ready: (1) **Product** — clear, genuinely useful core promise; (2) **Experience** — complete, considered primary workflow; (3) **Engineering** — simple, robust, maintainable implementation; (4) **Reliability** — behaviour under failure, interruption, and recovery; (5) **Performance** — actual measurements, not guesses; (6) **Craft** — no rough detail you would hesitate to put your name on; (7) **Agent readiness** — clean programmatic inspection and operation; (8) **Commercial readiness** — defensible claims, dependencies, licensing, and operating assumptions.
- Maintain an explicit threat model and realistic-failure boundary per project (what attackers, faults, and inputs are in scope vs out of scope) so reviews catch real bugs without spiralling on unrealistic synthetic edge cases.

## Checks for existing and new projects

Use [Lauren Tan's engineering checklist](https://x.com/poteto/status/2130046873268334977) when setting up a project or changing behaviour. Keep checks in the repository so people and agents can run them with the same command.

- Start with the failure that matters. Encode invalid states in types or reject them at the boundary. Remove obsolete paths. Use a syntax-aware tool for broad rewrites.
- Extend the project's existing check command. Cover formatting, types, lint, dependency boundaries, unused code and public behaviour. Run the same command in CI on a clean checkout with locked dependencies. Keep the local feedback loop short. Give longer checks a separate command and CI job.
- Reproduce a bug before fixing it. Test the real interface. Use fixtures for stable output, generated cases for boundaries and a reference model for stateful rules. Change one rule on purpose in a disposable copy to see whether the test catches it. A build failure does not count.
- Map observable outcomes to tests before adding or merging cases. Avoid duplicate coverage. Keep real integrations. Replace tests only when both versions pass the same inputs and catch the same deliberate fault or regression.
- Isolate writable state per test. Control the clock and check just before, at and after a cutoff. Use `scripts/project-check --run --probe` to expose shared temp files and time zone assumptions.
- For high-risk decisions, state an invariant and test it at runtime. Consider a solver or model checker for the smallest useful rule. State what the proof covers. Use replayable traces for timing and concurrency bugs. Redact private data. Plan a limited rollout and a way back for live changes.
- Before adding a prompt, skill or review rule, check what a tool can decide. For the rest, keep representative inputs, expected outcomes and a baseline. Compare results with and without the rule. Record regressions and remove rules that do not help.
- For a new repo, include a failing example, a passing check and a CI entry before the first merge. For existing repos, preserve stronger checks. Report specific gaps rather than declaring a project verified because a file exists.

Run `scripts/project-check --plan` at the root to see the checks for this checkout. Read the commands before `scripts/project-check --run`. Add an executable `scripts/check` for project-specific setup and run the same check in CI. A plan does not prove that tests ran.

`--run` reports step times and exit codes on stderr. Compare full runs before and after with the same inputs, machine and cache state. For local feedback, `--run --fast` uses an executable `scripts/test-fast` or falls back to the full check. Select affected tests only when dependencies are known. Run all checks for shared or unknown changes and before merge. Never silently skip steps or retry flakes. On private repos, keep CI on `pull_request` (skip draft PRs; iterate locally before marking ready) plus `workflow_dispatch` rather than double-running pure-test CI on `push: main`, use `ubuntu-slim` for lightweight/glue/non-Docker/non-browser jobs and `ubuntu-latest` for browser/Docker/heavy compute, avoid over-sharding short (<3–4 min) suites, path-filter heavy browser/Docker/polyglot lanes, set Dependabot to `monthly` (`open-pull-requests-limit: 1`), and ship `.greptile/config.json` (`strictness: 2`, `commentTypes: ["logic", "syntax"]`, `autoReview: ["open"]`, `triggerOnDrafts: false`). Split CI into parallel `checks` and isolated browser/E2E shards (`--only-shell chromium` when headless-shell suffices, browser caching when measured faster, configurable `E2E_PORT`, `fullyParallel: true`, `retries: 0`, shard-completeness guard) only when suites genuinely exceed ~3–4 minutes, move heavy mutation/fuzz/reproducibility/secondary-browser/cross-OS/release suites to tags or `workflow_dispatch`, and end conditional or sharded CI with a fail-closed always-run gate job.

## Tooling

Copy the matching configs from `tooling/<language>/` in mattpjohnston/repo-seed. Warnings are errors in CI.

- TypeScript: oxc (oxfmt + oxlint, type-aware) and strict `tsc` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`). Add `noImplicitReturns`, `noPropertyAccessFromIndexSignature` and `verbatimModuleSyntax` as repo-rules already requires.
- Python: uv, ruff (format + lint, broad rule set) and ty (strict), all in CI.
- Rust: rustfmt, clippy `-D warnings` with pedantic, cargo deny.
- Go: gofmt/gofumpt, golangci-lint (strict set), go vet.
- C/C++: clang-format, clang-tidy with warnings as errors, `-Wall -Wextra -Werror`, and sanitizers in tests.

Read [docs/PRODUCT.md](docs/PRODUCT.md), [docs/DESIGN.md](docs/DESIGN.md), and [docs/SECURITY.md](docs/SECURITY.md) for product scope, design bar, and threat model.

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
   - Clean 1200x675 dark-mode SVG card rendered live from current telemetry with watermark + attributions.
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

