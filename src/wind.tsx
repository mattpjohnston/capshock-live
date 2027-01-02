import { time } from "./chart.ts";
import { rankWindFarms } from "./curtailment.ts";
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

export function WindFarms({ s }: { s: Snapshot }) {
  const v = s.turnDown;
  if (!v) return null;
  const { largest, unassigned } = rankWindFarms(v.units);
  if (!largest.length && !unassigned) return null;
  return (
    <>
      {largest.length > 0 && (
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
            <p class="source">
              Ranked by how much the grid operator asked each farm to cut output, averaged over the half hour. Offshore
              farms: sea area or nearest coast not listed.
            </p>
          </caption>
          <thead>
            <tr>
              <th scope="col">Named wind farm</th>
              <th scope="col" class="place">
                Location
              </th>
              <th scope="col">Average reduction</th>
            </tr>
          </thead>
          <tbody>
            {largest.map(({ name, region, mw }) => (
              <tr>
                <th scope="row">{name}</th>
                <td class="place">{region ?? "Location not listed"}</td>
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
      )}
      {unassigned > 0 && (
        <p class="source">{unassigned < 1 ? "<1" : whole(unassigned)} MW of wind could not be assigned to a farm.</p>
      )}
    </>
  );
}
