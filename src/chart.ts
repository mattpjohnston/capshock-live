import { halfHour, periods as counts } from "./archive.ts";
import { cap, type Snapshot } from "./data.ts";

export const time = (value: string) => value.slice(11, 16);
export function price(value: number | null) {
  return value === null ? "—" : value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function comparison(s: Snapshot) {
  if (s.price === null || s.deltaPercent === null) return "Current price unavailable";
  if (s.price < 0) return "Negative wholesale price";
  if (s.deltaPercent === 0) return "At the cap";
  return Math.abs(s.deltaPercent).toFixed(1) + "% " + (s.deltaPercent < 0 ? "below" : "above") + " the cap";
}

const green = "#43e6ac",
  highPrice = "#ffc263",
  red = "#ff7575";

export type Series = {
  points: { start: string; penceKwh: number; gbpMwh: number }[];
  start: number;
  periods: number;
};

export function today(s: Snapshot): Series {
  return { points: s.prices, start: Date.parse(s.at.slice(0, 10) + "T00:00:00Z"), periods: counts["24h"] };
}
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function chart(s: Snapshot, share = false, { points, start: windowStart, periods } = today(s)) {
  const divisions = periods === counts["7d"] ? 7 : 6;
  const axis = Array.from({ length: divisions + 1 }, (_, i) => {
    const at = new Date(windowStart + (i * periods * halfHour) / divisions);
    const label =
      periods > counts["24h"]
        ? dayFormat.format(at)
        : i === divisions && at.getUTCHours() === 0 && at.getUTCMinutes() === 0
          ? "24:00"
          : time(at.toISOString());
    return { x: (720 * i) / divisions, label, minor: (i % 2 === 1 && i !== divisions) || (divisions === 7 && i === 6) };
  });
  const values = points.map((p) => p.penceKwh);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  // Mark the cut in both axes so quiet half hours stay readable alongside the retail cap.
  const split = values.length > 0 && high < 18 && low >= -5;
  const step = split ? (high <= 10 ? 2.5 : 5) : Math.max(10, Math.ceil((Math.max(high, cap) - low) / 50) * 10);
  const bottom = Math.floor(low / step) * step;
  const top = split ? Math.max(2 * step, Math.ceil(high / step) * step) : Math.max(cap, high);
  const start = split ? 84 : 36;
  const y = (value: number) => (split && value === cap ? 32 : start + ((top - value) / (top - bottom)) * (288 - start));
  const ticks = [];
  for (let n = bottom; n <= top; n += step) if (Math.abs(y(n) - y(cap)) > 18) ticks.push(n);
  const xy = points.map((p) => ({
    x: Number((((Date.parse(p.start) - windowStart) * 720) / (halfHour * periods)).toFixed(3)),
    y: y(p.penceKwh),
    ...p,
  }));
  const trace = xy
    .map((p, i) => {
      const previous = xy[i - 1];
      return (
        (previous && Date.parse(p.start) - Date.parse(previous.start) === halfHour ? "L" : "M") +
        p.x +
        " " +
        p.y.toFixed(2)
      );
    })
    .join("");
  const last = xy.at(-1);
  const marks = xy
    .map((p) => {
      const current = p.start === s.current?.start;
      const size = current ? 9 : periods === counts["24h"] ? 4 : 2;
      return `<rect class="sample" x="${p.x / 7.2}%" y="${p.y / 2.88}%" width="${size}" height="${size}" transform="translate(${-size / 2} ${-size / 2})" fill="${p.penceKwh < cap ? green : highPrice}"/>`;
    })
    .join("");
  const grid = ticks.map((n) => `M0 ${y(n)}H720`).join("") + axis.map(({ x }) => `M${x} 32V288`).join("");
  const svg = `<svg aria-hidden="true" ${share ? 'x="80" y="224" width="1040" height="240"' : 'width="100%" height="100%"'} overflow="visible">
    <svg viewBox="0 0 720 288" preserveAspectRatio="none" overflow="visible" fill="none">
      <path d="${grid}" stroke="#2b2e31" vector-effect="non-scaling-stroke"/>
      ${split ? '<path d="M-4 56l8 -5m-8 11l8 -5M716 56l8 -5m-8 11l8 -5" stroke="#a8adb2" vector-effect="non-scaling-stroke"/>' : ""}
      <path d="M0 ${y(cap)}H720" stroke="${red}" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>
      ${last && last.start === s.current?.start ? `<path d="M${last.x} ${last.y}V288" stroke="#81868c" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>` : ""}
      <path class="trace" d="${trace}" stroke="${green}" stroke-width="2" vector-effect="non-scaling-stroke"/>
      ${high >= cap ? `<clipPath id="above"><rect width="720" height="${y(cap)}"/></clipPath><path d="${trace}" stroke="${highPrice}" stroke-width="2" vector-effect="non-scaling-stroke" clip-path="url(#above)"/>` : ""}
    </svg>${marks}
    </svg>`;
  if (share) {
    return (
      svg +
      ticks
        .map(
          (n) =>
            `<text x="68" y="${224 + (y(n) * 240) / 288 + 5}" font-size="16" text-anchor="end" fill="#a8adb2">${n}</text>`,
        )
        .join("") +
      `<text x="1120" y="${224 + (y(cap) * 240) / 288 - 10}" text-anchor="end" font-size="18" fill="${red}">1 Jan 2027 Ofgem cap    ${cap} p/kWh</text>`
    );
  }
  const labels =
    ticks.map((n) => `<span class="ytick" style="top:${y(n) / 2.88}%">${n}</span>`).join("") +
    axis
      .map(
        ({ x, label, minor }) => `<span class="xtick${minor ? " minor" : ""}" style="left:${x / 7.2}%">${label}</span>`,
      )
      .join("");
  return `<div class="plot" data-periods="${periods}" role="img" aria-label="GB half-hourly wholesale prices in pence per kilowatt hour, UTC. ${split ? "The scale breaks below the cap." : ""} Use the table for exact prices.">
    ${svg}${labels}
    <div class="reference" style="top:${y(cap) / 2.88}%"><span>1 Jan 2027 Ofgem cap</span><span>${cap} p/kWh</span></div>
    ${!points.length ? '<span class="empty">No prices in this range</span>' : ""}
    <output hidden></output></div>`;
}
