import { time } from "./chart.ts";
import type { Snapshot } from "./data.ts";

const whole = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 0 });
export function windSummary(s: Snapshot) {
  const v = s.turnDown;
  if (!v || v.windMwh === null) return { gw: null, roundedGw: null, partial: true, display: "—" };
  const unknown = v.units.reduce((sum, u) => sum + (u.fuel ? 0 : u.mwh), 0);
  const partial = v.windPartial && (v.partial || unknown >= (v.mwh ?? 0) * 0.01);
  const gw = (v.windMwh * 2) / 1000;
  const roundedGw = gw > 0 && gw < 0.05 ? null : Math.round(gw * 10) / 10;
  return { gw, partial, roundedGw, display: roundedGw === null ? "<0.1" : roundedGw.toFixed(1) };
}

export function WindReading({ s }: { s: Snapshot }) {
  const v = s.turnDown;
  const { gw, partial, display } = windSummary(s);
  const generated = s.fuel?.mix.find((item) => item.name === "Wind")?.mw;
  const share = gw && generated !== undefined ? (100 * gw) / (gw + generated / 1000) : null;
  const hourly = v?.windGbp == null ? null : v.windGbp * 2;
  const rounded = hourly !== null && Math.abs(hourly) >= 10000 ? Math.round(hourly / 1000) * 1000 : hourly;
  return (
    <>
      <p class="wind-lead">
        {gw ? (
          <>
            <data>
              {display}
              <small> GW</small>
            </data>{" "}
            of wind held back
          </>
        ) : gw === null ? (
          "Wind curtailment unavailable"
        ) : (
          "No wind held back"
        )}
      </p>
      {v && (
        <span class="source">
          Elexon,{" "}
          <time datetime={v.from}>
            {time(v.from)}–{time(v.to)} UTC
          </time>{" "}
          average
        </span>
      )}
      {share !== null && (
        <p>
          {share < 1 ? "Less than " : "About "}
          <data>{share < 1 ? 1 : whole(share)}%</data> of available wind.
        </p>
      )}
      {rounded !== null && gw !== 0 && (
        <p>
          About{" "}
          <data>
            {rounded < 0 ? "−" : ""}£{whole(Math.abs(rounded))}/hr
          </data>{" "}
          at the wholesale price.
        </p>
      )}
      {v && gw !== null && gw !== 0 && rounded === null && <p>Wholesale value unavailable.</p>}
      {v && partial && (
        <p class="delay">
          {v.partial ? "Some generator output plans are missing." : "Some generators have no recorded fuel type."}{" "}
          {gw !== null && "The estimate covers identified wind only."}
        </p>
      )}
    </>
  );
}

// Strip Elexon unit labels, preserving distinct sites such as Moray East and Moray West.
function farmName(name: string) {
  return name
    .trim()
    .replace(/^HORNSEA_(?:WF_)?(\d+)[A-C]$/, "Hornsea $1")
    .replace(/^RACE_BANK_Z\d+$/, "Race Bank")
    .replace(/^WALNEY_\d+$/, "Walney")
    .replace(/^(Hagshaw Repower|Gunfleet Sands) \d+$/i, "$1")
    .replace(/,?\s+(?:unit|generator unit|module|OSP(?:[EW]| east| west)?|limited)\s*\d+$/i, "")
    .replace(/\s+(?:offshore )?(?:wind farm|wind|WF|offshore)(?: offshore)?(?:[ -]?(?:\d+|one|two))?$/i, "")
    .replace(/^Seagreen1$/i, "Seagreen");
}

export function WindFarms({ s }: { s: Snapshot }) {
  const v = s.turnDown;
  if (!v) return null;
  const farms = new Map<string, { name: string; mw: number }>();
  for (const unit of v.units) {
    if (unit.fuel !== "WIND" || !unit.name) continue;
    if (unit.name.startsWith(unit.unit + "-") || unit.name.replace(/^[TE][_-]/, "") === unit.unit.replace(/^[TE]_/, ""))
      continue;
    const name = farmName(unit.name);
    const key = name.toLowerCase();
    const farm = farms.get(key);
    if (farm) farm.mw += unit.averageMw;
    else farms.set(key, { name, mw: unit.averageMw });
  }
  if (!farms.size) return null;
  const largest = [...farms.values()].toSorted((a, b) => b.mw - a.mw).slice(0, 5);
  return (
    <table class="reductions">
      <caption>
        <div>
          Largest wind farm reductions
          <span class="source">
            Elexon,{" "}
            <time datetime={v.from}>
              {time(v.from)}–{time(v.to)} UTC
            </time>
          </span>
        </div>
      </caption>
      <thead>
        <tr>
          <th scope="col">Named wind farm</th>
          <th scope="col">Average reduction</th>
        </tr>
      </thead>
      <tbody>
        {largest.map(({ name, mw }) => (
          <tr>
            <th scope="row">{name}</th>
            <td>
              <data>
                {mw < 1 ? "<1" : whole(mw)}
                <small> MW</small>
              </data>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
