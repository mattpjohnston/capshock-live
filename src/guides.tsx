import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { utcDate, day, price, stampDate, sterling, time } from "./chart.ts";
import { capExpiry, type Snapshot } from "./data.ts";
import { bmrs, home, market, neso, pageModified, retail, type Guide } from "./discovery.ts";
import { january, regionalCaps, type RegionalCap } from "./rates.ts";
import { documentHtml } from "./site.tsx";
import { coverageHint, mix, settlement, wholesaleReadings } from "./view.ts";
import { WindFarms, WindReading, windSummary } from "./wind.tsx";

const pounds = (amount: number) => "£" + amount.toLocaleString("en-GB");
const rate = (pence: number) => pence.toFixed(2);

function Questions({ items }: { items: [string, Child][] }) {
  return (
    <section class="questions">
      <h2>Questions and answers</h2>
      {items.map(([question, answer]) => (
        <>
          <h3>{question}</h3>
          <p>{answer}</p>
        </>
      ))}
    </section>
  );
}

const comparison: [string, Child] = [
  "Why can the retail price cap differ from the wholesale electricity price?",
  <>
    Suppliers buy electricity over time. A household unit rate also covers network charges, policy costs and supplier
    costs. A single wholesale price can rise above the retail rate. The gap does not measure savings.
  </>,
];
const typical: [string, Child] = [
  "What is a typical gas and electricity bill?",
  <>
    It is an annual estimate at Direct Debit rates for a household using 2,500 kWh of electricity and 9,500 kWh of gas.
    The price cap limits unit rates and standing charges. Your bill depends on how much you use.
  </>,
];

function OfgemSources() {
  return (
    <p class="source">
      <a href={january.sourceUrl}>Ofgem Energy Price Cap Q1 2027 (1 Jan–31 Mar 2027)</a>
      <br />
      <a href={january.previousSourceUrl}>Ofgem Energy Price Cap (1 Oct–31 Dec 2026)</a>
    </p>
  );
}
function Wholesale({ s, lead = false, region }: { s: Snapshot; lead?: boolean; region?: RegionalCap }) {
  const p = s.current;
  const cap = region?.electricityUnitPence ?? s.cap;
  const gap = p && p.penceKwh > 0 && region && !s.capExpired ? Math.round((p.penceKwh - cap) * 1000) / 1000 : null;
  return (
    <section class={lead ? "lead" : "context"}>
      {lead ? <h1>UK wholesale electricity price today</h1> : <h2>GB wholesale electricity</h2>}
      {p ? (
        <>
          <p class="figure">
            <data>
              {price(p.penceKwh)}
              <small> p/kWh</small>
            </data>
          </p>
          {region && gap !== null ? (
            <p>
              {gap === 0 ? (
                "Wholesale matches"
              ) : (
                <>
                  Wholesale is <data>{Math.abs(gap) < 0.005 ? "<0.01" : price(Math.abs(gap))} p/kWh</data>{" "}
                  {gap < 0 ? "below" : "above"}
                </>
              )}{" "}
              the January electricity rate of <data>{rate(cap)} p/kWh</data> in {placeName(region.name)}.
            </p>
          ) : (
            <p>
              On {utcDate(p.start)} during {settlement(p.start)}, the GB wholesale electricity price was{" "}
              <data>{price(p.penceKwh)} p/kWh</data> or{" "}
              <data>
                {sterling(p.gbpMwh)}
                <small>/MWh</small>
              </data>
              .{p.penceKwh < 0 && " The wholesale price is negative."}
            </p>
          )}
          <p class="source">
            <a href={bmrs}>Elexon BMRS</a>,{" "}
            <time datetime={p.start}>
              {day(p.start)} {settlement(p.start)}
            </time>
          </p>
        </>
      ) : (
        <p>
          GB wholesale price unavailable from <a href={bmrs}>Elexon BMRS</a>.
        </p>
      )}
      {s.capExpired ? (
        lead && <p class="delay">{capExpiry}</p>
      ) : region ? (
        <p>The retail rate includes network and other costs.</p>
      ) : (
        <p>
          Wholesale only. The January retail cap of <data>{s.cap} p/kWh</data> is the GB average for electricity and
          includes network and other costs.
        </p>
      )}
    </section>
  );
}

const placeName = (name: string) => (name.endsWith("Midlands") ? "the " + name : name);

function regionalRate(r: RegionalCap) {
  return `In Q1 2027, the capped single-rate Direct Debit price for electricity in ${placeName(r.name)} is ${rate(r.electricityUnitPence)} p/kWh plus a standing charge of ${rate(r.electricityStandingPence)} p/day.`;
}

function regionalRank(r: RegionalCap) {
  // Choose the rank nearest either end, preferring clear differences to ties after rounding.
  const metrics = ["annualPounds", "electricityStandingPence", "electricityUnitPence", "annualDeltaPounds"] as const;
  const [best] = metrics
    .map((key) => {
      const lower = regionalCaps.filter((area) => area[key] < r[key]).length;
      const higher = regionalCaps.filter((area) => area[key] > r[key]).length;
      return {
        key,
        low: lower < higher,
        ahead: Math.min(lower, higher),
        tied: lower + higher + 1 < regionalCaps.length,
      };
    })
    .toSorted((a, b) => Number(a.tied) - Number(b.tied) || a.ahead - b.ahead);
  if (!best) return null;
  const ordinal = ["", "second ", "third ", "fourth ", "fifth ", "sixth ", "seventh "][best.ahead];
  const position = (best.tied ? "joint " : "") + ordinal;
  const rank = position + (best.low ? "lowest" : "highest");
  const where = placeName(r.name);
  const among = "among the " + regionalCaps.length + " GB regions";
  if (best.key === "annualPounds")
    return (
      <>
        The typical gas and electricity bill in {where} is <data>{pounds(r.annualPounds)}</data> a year, the {rank}{" "}
        {among}.
      </>
    );
  if (best.key === "electricityStandingPence")
    return (
      <>
        {r.name} has the {rank} electricity standing charge {among}.
      </>
    );
  if (best.key === "electricityUnitPence")
    return (
      <>
        The January electricity rate in {where} is the {rank} {among}.
      </>
    );
  return (
    <>
      The typical gas and electricity bill in {where} rises by <data>{pounds(r.annualDeltaPounds)}</data> a year, the{" "}
      {position}
      {best.low ? "smallest" : "largest"} increase {among}.
    </>
  );
}

function zeroForecast(generation: Snapshot["regions"][number]["mix"]) {
  const fuels = generation.filter((part) => part.percent > 0).toSorted((a, b) => b.percent - a.percent);
  if (fuels.length && fuels.every((part) => ["wind", "solar", "hydro", "nuclear"].includes(part.fuel))) {
    const shares = fuels.map((part) => part.percent + "% " + part.fuel);
    return (
      " NESO forecasts " +
      new Intl.ListFormat("en-GB").format(shares) +
      " for this half-hour. It counts no direct CO₂ emissions from these sources."
    );
  }
  return " NESO forecasts very low emissions for this half-hour. The value rounds to zero grams per kWh.";
}

function RegionGuide({ region: r, s }: { region: RegionalCap; s: Snapshot }) {
  const area = s.regions.find((a) => a.regionid === r.nesoId);
  return (
    <main>
      <div>
        <section class="lead">
          <h1>{r.name} energy price cap, January 2027</h1>
          <p>{regionalRate(r)}</p>
          {s.capExpired && <p class="delay">{capExpiry}</p>}
          <p class="figure">
            <data>
              {rate(r.electricityUnitPence)}
              <small> p/kWh</small>
            </data>
          </p>
          <p>
            {regionalRank(r)} In Oct–Dec 2026 the electricity rate was{" "}
            <data>{rate(r.previousElectricityUnitPence)} p/kWh</data>.
          </p>
          <dl class="readings">
            <div>
              <dt>Electricity standing charge</dt>
              <dd>
                <data>{rate(r.electricityStandingPence)} p/day</data>
              </dd>
            </div>
            <div>
              <dt>Gas unit rate</dt>
              <dd>
                <data>{rate(r.gasUnitPence)} p/kWh</data>
              </dd>
            </div>
            <div>
              <dt>Gas standing charge</dt>
              <dd>
                <data>{rate(r.gasStandingPence)} p/day</data>
              </dd>
            </div>
          </dl>
          <p>Electricity includes 0% VAT. Gas includes 5% VAT.</p>
          <p>
            The typical gas and electricity bill is <data>{pounds(r.annualPounds)}/yr</data>, up{" "}
            <data>{pounds(r.annualDeltaPounds)}</data> from <data>{pounds(r.previousAnnualPounds)}</data> in Oct–Dec
            2026.
          </p>
          <p>
            <span>
              <a href="/#postcode">Look up your postcode</a> or{" "}
            </span>
            <a href={retail.path + "#compare"}>compare all 14 regions</a>.
          </p>
          <OfgemSources />
        </section>
      </div>
      <div>
        <Wholesale s={s} region={r} />
        <section>
          <h2>Regional carbon intensity</h2>
          {area ? (
            <>
              <p>
                The {r.name} forecast is <data>{area.forecast} gCO₂/kWh</data>.
                {area.forecast === 0 && zeroForecast(area.mix)}
              </p>
              <p class="source">
                <a href={neso}>NESO Carbon Intensity</a>,{" "}
                <time datetime={area.time}>
                  {day(area.time)} {settlement(area.time)}
                </time>
              </p>
            </>
          ) : (
            <p>
              Regional forecast unavailable from <a href={neso}>NESO Carbon Intensity</a>.
            </p>
          )}
        </section>
      </div>
      <Questions
        items={[
          [
            "What is the electricity price cap in " + placeName(r.name) + " for Q1 2027?",
            <>{regionalRate(r)} The standing charge applies even on days when you use no electricity.</>,
          ],
          comparison,
          [
            "Who operates the electricity network in " + placeName(r.name) + "?",
            r.operator +
              " operates the local electricity network. The network operator maintains cables and substations. Your supplier handles your tariff and bill.",
          ],
          typical,
        ]}
      />
    </main>
  );
}
function CapGuide({ s }: { s: Snapshot }) {
  return (
    <main>
      <section class="lead">
        <h1>Ofgem energy price cap Q1 2027</h1>
        {s.capExpired && <p class="delay">{capExpiry}</p>}
        <p class="figure">
          <data>
            £2,166<small>/yr</small>
          </data>
        </p>
        <p>
          On 1 January 2027 the typical annual gas and electricity bill in Great Britain rises by <data>£443</data> or{" "}
          <data>26%</data>, from <data>£1,723</data> in Oct–Dec 2026 to <data>£2,166</data>.
        </p>
        <p>
          The GB average Direct Debit electricity rate is <data>{s.cap} p/kWh</data> including 0% VAT. Rates apply from
          1 January to 31 March 2027.
        </p>
        <OfgemSources />
      </section>
      <Wholesale s={s} />
      <section class="comparison">
        <h2 id="compare">Compare all 14 regions</h2>
        <p>
          Direct Debit rates for single-rate electricity and gas. Bills include both standing charges and 5% VAT on gas.
        </p>
        <p class="matrix-help">Scroll across for gas rates and annual bills.</p>
        <div class="matrix" role="region" aria-labelledby="compare" tabindex={0}>
          <table>
            <thead>
              <tr>
                {[
                  "Region",
                  "Electricity p/kWh",
                  "Electricity p/day",
                  "Gas p/kWh",
                  "Gas p/day",
                  "Typical bill £/yr",
                  "Annual change",
                ].map((label) => (
                  <th scope="col">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {regionalCaps.map((r) => (
                <tr>
                  <th scope="row">
                    <a href={r.path}>{r.name}</a>
                  </th>
                  <td>{rate(r.electricityUnitPence)}</td>
                  <td>{rate(r.electricityStandingPence)}</td>
                  <td>{rate(r.gasUnitPence)}</td>
                  <td>{rate(r.gasStandingPence)}</td>
                  <td>{pounds(r.annualPounds)}</td>
                  <td>+{pounds(r.annualDeltaPounds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Questions
        items={[
          [
            "What is the Ofgem energy price cap?",
            "The cap sets the most suppliers can charge for each unit of energy and each day of supply on a default tariff in Great Britain. Rates vary by region, payment method and meter type.",
          ],
          typical,
          comparison,
        ]}
      />
    </main>
  );
}

function MarketGuide({ s }: { s: Snapshot }) {
  const points = s.rollingPrices.toReversed();
  const values = points.map((p) => p.penceKwh);
  const coverage = coverageHint(s.at, points[0]?.start, points.length, 48);
  const negative = values.filter((n) => n < 0).length;
  return (
    <main>
      <div>
        <Wholesale s={s} lead />
        <section>
          <h2>Last 24 hours</h2>
          {points.length ? (
            <>
              <p>
                Recorded range{" "}
                <data>
                  {price(Math.min(...values))} to {price(Math.max(...values))} p/kWh
                </data>
                . {negative} negative {negative === 1 ? "half-hour" : "half-hours"}.
              </p>
              <p class="source">
                Elexon BMRS, {coverage && coverage + " as of "}
                <time datetime={s.at}>{stampDate(s.at)} UTC</time>
              </p>
              <table>
                <caption>Recent settlements, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Start UTC</th>
                    <th scope="col">p/kWh</th>
                    <th scope="col">£/MWh</th>
                  </tr>
                </thead>
                <tbody>
                  {points.slice(0, 12).map((p) => (
                    <tr>
                      <td>
                        <time datetime={p.start}>{stampDate(p.start)}</time>
                      </td>
                      <td>{price(p.penceKwh)}</td>
                      <td>{price(p.gbpMwh)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p>Settlement prices unavailable.</p>
          )}
        </section>
      </div>
      <div class="supply">{raw(mix(s))}</div>
      <Questions
        items={[
          [
            "What is the wholesale electricity price?",
            "The Market Index Price is a volume-weighted price of short-term electricity trades for a half-hour settlement period. We use APXMIDP from Elexon BMRS. Great Britain covers England, Scotland and Wales. Northern Ireland is in a separate market.",
          ],
          [
            "What does a negative electricity price mean?",
            "At a negative wholesale price, sellers pay buyers to take electricity. Your household price only follows the market if your tariff does.",
          ],
          comparison,
        ]}
      />
    </main>
  );
}
function WindGuide({ s }: { s: Snapshot }) {
  const v = s.turnDown;
  return (
    <main>
      <section class="lead">
        <h1>GB wind curtailment live</h1>
        <WindReading s={s} />
        {v?.windMwh === 0 && (
          <p>
            On {utcDate(v.from)} during {time(v.from)}–{time(v.to)} UTC, the estimated reduction in GB wind output
            averaged <data>0 GW</data>.
          </p>
        )}
        <WindFarms s={s} />
        <p class="source">
          <a href={bmrs}>Elexon BMRS</a>, BOALF and PN {v && <time datetime={v.to}>{stampDate(v.to)} UTC</time>}
        </p>
      </section>
      <section class="context">
        <h2>How we estimate the reduction</h2>
        <p>Wind curtailment is a reduction in wind farm output below its plan at the grid operator’s request.</p>
        <p>
          For each wind unit, we compare its physical notification (PN) with the latest accepted instruction (BOALF)
          flagged for system constraints. We average reductions over 30 minutes.
        </p>
        <p>
          We estimate available wind by adding the average reduction to the latest recorded wind output. The percentage
          shows how much of that total the grid operator held back.
        </p>
        <p>
          {v?.benchmarkAt && v.benchmarkGbpMwh !== null ? (
            <>
              We estimate the hourly value by multiplying the average reduction in MW by{" "}
              <data>{sterling(v.benchmarkGbpMwh)}/MWh</data>, the Elexon market price for{" "}
              <time datetime={v.benchmarkAt}>{settlement(v.benchmarkAt)}</time>.{" "}
            </>
          ) : (
            ""
          )}
          Actual payments depend on the accepted bids.
        </p>
      </section>
      <Questions
        items={[
          [
            "Why are wind farms paid to turn down?",
            "When lines cannot carry all the available power, the operator can accept bids to reduce generation on one side of a bottleneck and increase it elsewhere. A payment can compensate a wind farm for lost revenue.",
          ],
          ["How do MW and GW compare?", "One gigawatt is 1,000 megawatts. We report average power over a half-hour."],
        ]}
      />
    </main>
  );
}

export function guide(page: Guide, s: Snapshot) {
  const trail = [home, page];
  const modified = pageModified(page, s);
  const title = page.name + ", CapShock Live";
  if ("dnoId" in page) {
    return documentHtml(
      {
        title: page.name + " energy price cap Q1 2027, CapShock Live",
        modified,
        description: regionalRate(page),
        trail: [home, retail, page],
        readings: [
          ...wholesaleReadings(s),
          { name: "Electricity", value: page.electricityUnitPence, unitText: "p/kWh" },
          { name: "Electricity, Oct–Dec 2026", value: page.previousElectricityUnitPence, unitText: "p/kWh" },
          { name: "Electricity standing charge", value: page.electricityStandingPence, unitText: "p/day" },
          { name: "Gas", value: page.gasUnitPence, unitText: "p/kWh" },
          { name: "Gas standing charge", value: page.gasStandingPence, unitText: "p/day" },
          { name: "Typical gas and electricity bill", value: page.annualPounds, unitText: "GBP/year" },
          { name: "Increase since Oct–Dec 2026", value: page.annualDeltaPounds, unitText: "GBP/year" },
        ],
      },
      <RegionGuide region={page} s={s} />,
    );
  }
  if (page.path === retail.path)
    return documentHtml(
      {
        title,
        modified,
        trail,
        description:
          "Compare capped electricity and gas rates in all 14 GB regions from January to March 2027. The typical annual bill rises 26% to £2,166.",
        readings: [
          ...wholesaleReadings(s),
          { name: "Typical gas and electricity bill", value: 2166, unitText: "GBP/year" },
          { name: "Electricity", value: s.cap, unitText: "p/kWh" },
        ],
      },
      <CapGuide s={s} />,
    );
  if (page.path === market.path)
    return documentHtml(
      {
        title,
        modified,
        coverage: s.rollingPrices[0] ? s.rollingPrices[0].start + "/" + s.at : s.at,
        trail,
        description:
          "Check the latest GB wholesale electricity price, negative half-hours, fuel mix and carbon intensity.",
        readings: wholesaleReadings(s),
      },
      <MarketGuide s={s} />,
    );
  const { roundedGw, partial } = windSummary(s);
  return documentHtml(
    {
      title,
      modified,
      coverage: s.turnDown ? s.turnDown.from + "/" + s.turnDown.to : s.at,
      trail,
      description:
        "See how much wind power the GB grid operator held back over the last 30 minutes, with an estimate at wholesale price.",
      readings:
        roundedGw === null
          ? []
          : [
              {
                name: partial ? "Identified wind power held back, partial average" : "Average wind power held back",
                value: roundedGw,
                unitText: "GW",
              },
            ],
    },
    <WindGuide s={s} />,
  );
}

export function feedbackPage(state: { sent?: boolean; error?: string } = {}) {
  return documentHtml(
    {
      title: "Feedback, CapShock Live",
      description: "Send feedback about the CapShock Live dashboard, data and guides.",
      trail: [home, { path: "/feedback", name: "Feedback" }],
      readings: [],
    },
    <main class="feedback">
      <section>
        <h1>Feedback</h1>
        <p>Tell us about a problem with the dashboard, data or guides.</p>
        {state.sent && (
          <p id="feedback-status" role="status">
            Thanks. Your feedback has been received.
          </p>
        )}
        {state.error && (
          <p id="feedback-status" role="alert">
            {state.error}
          </p>
        )}
        <form method="post" action="/feedback">
          <label for="feedback-message">Your message</label>
          <textarea id="feedback-message" name="message" rows={8} maxlength={4000} required></textarea>
          <button class="primary" type="submit">
            Send feedback
          </button>
        </form>
      </section>
    </main>,
  );
}

export function notFound(region: boolean) {
  const title = region ? "Region not found" : "Page not found";
  return documentHtml(
    { title, description: "Find the live dashboard and regional electricity rates.", trail: [], readings: [] },
    <main>
      <section>
        <h1>{title}</h1>
        <p>
          Choose one of the 14 GB regions below or return to the <a href="/">live dashboard</a>.
        </p>
      </section>
    </main>,
    { missing: true },
  );
}
