import { cap, type Snapshot } from "./data.ts";

export const time = (value: string) => value.slice(11, 16);
export function price(value: number | null) {
  return value === null ? "—" : value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function comparison(s: Snapshot) {
  if (s.price === null || s.deltaPercent === null) return "Current wholesale price unavailable";
  if (s.price < 0) return "NEGATIVE WHOLESALE";
  if (s.deltaPercent === 0) return "Wholesale matches the Jan 2027 cap";
  return (
    "Wholesale is now " +
    Math.abs(s.deltaPercent).toFixed(1) +
    "% " +
    (s.deltaPercent < 0 ? "below" : "above") +
    " the Jan 2027 cap"
  );
}

export function chart(s: Snapshot, share = false) {
  const points = s.prices;
  const values = points.map((p) => p.penceKwh);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  // Keep variation visible on quiet days. Mark the omitted range on both axes.
  const split = values.length > 0 && high < 18 && low >= -5;
  const step = split ? (high <= 10 ? 2.5 : 5) : Math.max(10, Math.ceil((Math.max(high, cap) - low) / 50) * 10);
  const bottom = low < 0 ? Math.floor(low / step) * step : 0;
  const top = split ? Math.max(2 * step, Math.ceil(high / step) * step) : Math.max(cap, high);
  const startY = split ? 78 : 35;
  const y = (value: number) =>
    split && value === cap ? 29 : startY + ((top - value) / (top - bottom)) * (286 - startY);

  const midnight = Date.parse(s.at.slice(0, 10) + "T00:00:00Z");
  const ticks = [];
  for (let n = bottom; n <= top; n += step) if (Math.abs(y(n) - y(cap)) > 17) ticks.push(n);
  const hours = [0, 4, 8, 12, 16, 20, 24];
  const grid =
    ticks.map((n) => `<path d="M0 ${y(n)}H720"/>`).join("") +
    hours.map((n) => `<path d="M${n * 30} 29V286"/>`).join("");
  const xy = points.map((p) => ({ x: ((Date.parse(p.start) - midnight) / 86400000) * 720, y: y(p.penceKwh), ...p }));
  const lines: string[] = [];
  const areas: string[] = [];
  let segment = "";
  let first = 0;
  for (const [i, p] of xy.entries()) {
    const next = xy[i + 1];
    if (!segment) first = p.x;
    segment += (segment ? "L" : "M") + p.x + " " + p.y.toFixed(2);
    if (!next || next.x - p.x > 15) {
      lines.push(segment);
      areas.push(segment + "V286H" + first + "Z");
      segment = "";
    }
  }
  const end = xy.at(-1);
  const last = end && end.start === s.current?.start ? end : undefined;
  const color = last && last.penceKwh >= cap ? "#f9bb68" : "#37e6b0";
  const stop = y(cap) / 286;
  const tickLabels =
    ticks.map((n) => `<span class="ytick" style="top:${y(n) / 2.86}%">${n}</span>`).join("") +
    hours
      .map(
        (n) =>
          `<span class="xtick ${n % 8 ? "minor" : ""}" style="left:${(n / 24) * 100}%">${String(n).padStart(2, "0")}:00</span>`,
      )
      .join("");
  const svg = `<svg viewBox="0 0 720 286" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="fill" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#30e9b2" stop-opacity=".3"/><stop offset="1" stop-color="#30e9b2" stop-opacity=".015"/></linearGradient>
      <linearGradient id="stroke" x2="0" y2="286" gradientUnits="userSpaceOnUse"><stop offset="${stop}" stop-color="#f9bb68"/><stop offset="${stop}" stop-color="#37e6b0"/></linearGradient>
    </defs>
    <g stroke="#2a3543" stroke-dasharray="3 5">${grid}</g>
    ${split ? '<path d="M-4 51l8 -5m-8 11l8 -5M716 51l8 -5m-8 11l8 -5" stroke="#8693a6"/>' : ""}
    <path d="M0 ${y(cap)}H720" stroke="#ff5569" stroke-dasharray="8 5" stroke-width="1.8" class="cap-line"/>
    <path d="${areas.join("")}" fill="url(#fill)"/>
    <path d="${lines.join("")}" stroke="url(#stroke)" stroke-linejoin="round" stroke-linecap="round" stroke-width="3" fill="none" class="curve"/>
    ${xy.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="2" fill="${p.penceKwh < cap ? "#37e6b0" : "#f9bb68"}"/>`).join("")}
    ${last ? `<path d="M${last.x} ${last.y}V286" stroke="${color}" stroke-dasharray="4 4" opacity=".65"/><circle cx="${last.x}" cy="${last.y}" r="11" fill="${color}" opacity=".2"/><circle cx="${last.x}" cy="${last.y}" r="5.5" fill="${color}" stroke="#10161f" stroke-width="2"/>` : ""}
    </svg>`;
  if (share) {
    const axis = ticks
      .map(
        (n) =>
          `<text x="62" y="${231 + (y(n) * 238) / 286 + 5}" font-size="16" text-anchor="end" fill="#abb8ca">${n}</text>`,
      )
      .join("");
    return (
      svg.replace("<svg ", '<svg x="74" y="231" width="1050" height="238" ') +
      axis +
      `<text x="1124" y="${231 + (y(cap) * 238) / 286 - 10}" text-anchor="end" font-size="18" fill="#ff8090">1 JAN 2027 OFGEM CAP · ${s.cap}p/kWh</text>`
    );
  }
  const label = last
    ? `<b class="point${Math.abs(last.y - y(cap)) < 55 ? " under" : ""}" style="left:${Math.max(10, Math.min(90, last.x / 7.2))}%;top:${last.y / 2.86}%;color:${color}">${price(last.penceKwh)}p</b>`
    : "";
  return `<div class="plot" role="img" aria-label="Today's half-hourly wholesale prices in pence per kilowatt hour, UTC. ${split ? "The scale breaks below the cap." : ""} Use the table for exact prices.">${svg}${tickLabels}
    <div class="reference" style="top:${y(cap) / 2.86}%"><span>1 JAN 2027 OFGEM CAP</span><strong>${cap}p</strong></div>
    ${label}${points.length ? "" : '<span class="empty">No prices available for today</span>'}
    <output hidden></output>
    </div>`;
}
