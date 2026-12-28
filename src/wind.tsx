import { time } from "./chart.ts";
import type { Snapshot } from "./data.ts";

const whole = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 0 });
export function windSummary(s: Snapshot) {
  const v = s.turnDown;
  if (!v || v.windMwh === null) return { gw: null, partial: true };
  const unknown = v.units.reduce((sum, u) => sum + (u.fuel ? 0 : u.mwh), 0);
  const partial = v.windPartial && (v.partial || unknown >= (v.mwh ?? 0) * 0.01);
  const gw = (v.windMwh * 2) / 1000;
  return { gw, partial };
}

export function WindReading({ s }: { s: Snapshot }) {
  const v = s.turnDown;
  const { gw, partial } = windSummary(s);
  const units = v?.units.filter((u) => u.fuel === "WIND").slice(0, 5) ?? [];
  const value = v?.windGbp;
  const rounded = value == null ? null : Math.abs(value) >= 10000 ? Math.round(value / 1000) * 1000 : Math.round(value);
  return (
    <>
      <p class="wind-lead">
        {gw ? (
          <>
            <data>
              {gw < 0.001 ? "<0.001" : Number(gw.toFixed(3))}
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
      {rounded !== null && gw !== 0 && (
        <p>
          About{" "}
          <data>
            {rounded < 0 ? "−" : ""}£{whole(Math.abs(rounded))}
          </data>{" "}
          at wholesale price for these 30 minutes.
        </p>
      )}
      {v && gw !== null && rounded === null && <p>Wholesale value unavailable.</p>}
      {v && partial && (
        <p class="delay">
          {v.partial ? "Some generator output plans are missing." : "Some generators have no recorded fuel type."}{" "}
          {gw !== null && "The estimate covers identified wind only."}
        </p>
      )}
      {units.length > 0 && (
        <>
          <h3>Largest wind farm reductions</h3>
          <table class="reductions">
            <thead>
              <tr>
                <th scope="col">Wind farm unit</th>
                <th scope="col">Average reduction</th>
              </tr>
            </thead>
            <tbody>
              {units.map((u) => (
                <tr>
                  <th scope="row">{u.name ?? u.unit}</th>
                  <td>
                    <data>
                      {u.averageMw < 1 ? "<1" : whole(u.averageMw)}
                      <small> MW</small>
                    </data>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
