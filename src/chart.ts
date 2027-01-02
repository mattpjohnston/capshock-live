import { halfHour, periodStart, periods as counts, type HistoryRange, type Archive } from "./archive.ts";
import { capExpiry, type Snapshot } from "./data.ts";

export const time = (value: string) => value.slice(11, 16);
const standard = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const precise = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
export function price(value: number | null, exact = false) {
  if (value === null) return "—";
  if (value === 0) return "0.00";
  return (exact || Math.abs(value) < 0.005 ? precise : standard).format(value);
}
export const sterling = (value: number) => (value < 0 ? "-£" : "£") + price(Math.abs(value));
const green = "#43e6ac",
  highPrice = "#ffc263",
  red = "#ff7575";

type Point = Pick<Snapshot["rollingPrices"][number], "start" | "penceKwh" | "gbpMwh">;

export function priceSeries(s: Snapshot, range: HistoryRange, archive: Archive | null) {
  const periods = counts[range];
  const start = periodStart(Date.parse(s.at)) - (periods - 1) * halfHour;
  const byTime = new Map<string, Point>();
  for (const row of archive?.points ?? []) {
    if (row.price_gbp_mwh === null) continue;
    byTime.set(row.start_time, {
      start: row.start_time,
      gbpMwh: row.price_gbp_mwh,
      penceKwh: Number((row.price_gbp_mwh / 10).toFixed(3)),
    });
  }
  // The snapshot can arrive before its background archive write.
  for (const point of s.rollingPrices) byTime.set(point.start, point);
  const points = [...byTime.values()].toSorted((a, b) => a.start.localeCompare(b.start));
  return { points, start, periods };
}
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export const utcDate = (value: string) => dateFormat.format(Date.parse(value));
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const day = (value: string) => dayFormat.format(Date.parse(value));
export const stampDate = (value: string) => day(value) + " " + time(value);

type ShareChart = {
  x: number;
  y: number;
  width: number;
  height: number;
  tickSize: number;
  labelSize: number;
};

export function chart(
  s: Snapshot,
  share: false | ShareChart,
  { points, start: windowStart, periods }: ReturnType<typeof priceSeries>,
) {
  const { cap, capExpired } = s;
  const divisions = periods === counts["7d"] ? 7 : 6;
  const axis = Array.from({ length: divisions + 1 }, (_, i) => {
    const at = new Date(windowStart + (i * periods * halfHour) / divisions);
    const label =
      periods > counts["24h"]
        ? dayFormat.format(at)
        : i === divisions && at.getUTCHours() === 0 && at.getUTCMinutes() === 0
          ? "24:00"
          : time(at.toISOString());
    return {
      x: (720 * i) / divisions,
      label,
      date: i === 0 && periods === counts["24h"] ? dayFormat.format(at) : "",
      edge: i === 0 ? "first" : i === divisions ? "last" : "",
      minor: (i % 2 === 1 && i !== divisions) || (divisions === 7 && i === 6),
    };
  });
  const values = points.map((p) => p.penceKwh);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  // Mark the cut in both axes so quiet half hours stay readable alongside the retail cap.
  const split = !capExpired && values.length > 0 && high < 18 && low >= -5;
  const ceiling = capExpired ? Math.max(1, high) : Math.max(high, cap);
  const step = split ? (high <= 10 ? 2.5 : 5) : Math.max(10, Math.ceil((ceiling - low) / 50) * 10);
  const bottom = Math.floor(low / step) * step;
  const top = split ? Math.max(2 * step, Math.ceil(high / step) * step) : ceiling;
  const start = split ? 84 : 36;
  const y = (value: number) => (split && value === cap ? 32 : start + ((top - value) / (top - bottom)) * (288 - start));
  const ticks = [];
  for (let n = bottom; n <= top; n += step) if (capExpired || Math.abs(y(n) - y(cap)) > 18) ticks.push(n);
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
      return `<rect class="sample"${share ? "" : ` data-slot="${(Date.parse(p.start) - windowStart) / halfHour}"`} x="${p.x / 7.2}%" y="${p.y / 2.88}%" width="${size}" height="${size}" transform="translate(${-size / 2} ${-size / 2})" fill="${capExpired || p.penceKwh < cap ? green : highPrice}"/>`;
    })
    .join("");
  const grid =
    ticks.map((n) => `M0 ${y(n)}H720`).join("") +
    axis.map(({ x }) => (split ? `M${x} 32V48M${x} 72V288` : `M${x} 36V288`)).join("");
  const description = `GB half-hourly wholesale prices in pence per kilowatt hour, UTC. ${split ? "The scale breaks below the cap. " : ""}Use the table for exact prices.`;
  const svg = `<svg ${share ? `aria-hidden="true" x="${share.x}" y="${share.y}" width="${share.width}" height="${share.height}"` : `role="img" aria-label="${description}" width="100%" height="100%"`} overflow="visible">
    ${share ? "" : `<title>${description}</title>`}
    <svg viewBox="0 0 720 288" preserveAspectRatio="none" overflow="visible" fill="none">
      <path d="${grid}" stroke="#2b2e31" vector-effect="non-scaling-stroke"/>
      ${low < 0 ? `<path class="zero-line" d="M0 ${y(0)}H720" stroke="#959b9f" vector-effect="non-scaling-stroke"/>` : ""}
      ${split ? '<path d="M-4 56l8 -5m-8 11l8 -5M716 56l8 -5m-8 11l8 -5" stroke="#a8adb2" vector-effect="non-scaling-stroke"/>' : ""}
      ${capExpired ? "" : `<path d="M0 ${y(cap)}H720" stroke="${red}" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`}
      ${last && last.start === s.current?.start ? `<path d="M${last.x} ${last.y}V288" stroke="#81868c" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>` : ""}
      <path class="trace" d="${trace}" stroke="${green}" stroke-width="2" vector-effect="non-scaling-stroke"/>
      ${!capExpired && high >= cap ? `<clipPath id="above"><rect width="720" height="${y(cap)}"/></clipPath><path d="${trace}" stroke="${highPrice}" stroke-width="2" vector-effect="non-scaling-stroke" clip-path="url(#above)"/>` : ""}
    </svg>${marks}
    </svg>`;
  if (share) {
    const right = share.x + share.width;
    const headerY =
      share.y + (Math.min(capExpired ? start : y(cap), start) * share.height) / 288 - Math.round(share.labelSize * 0.7);
    const capLifted = !capExpired && y(cap) > start;
    const tickOffset = Math.round(share.tickSize * 0.32);
    return (
      svg +
      ticks
        .map(
          (n) =>
            `<text x="${share.x - 10}" y="${share.y + (y(n) * share.height) / 288 + tickOffset}" font-size="${share.tickSize}" text-anchor="end" fill="#a8adb2">${n}</text>`,
        )
        .join("") +
      (capExpired
        ? `<text x="${right}" y="${headerY}" text-anchor="end" font-family="Instrument Sans,Arial,sans-serif" font-size="${share.labelSize}" fill="${highPrice}">${capExpiry}</text>`
        : `${capLifted ? `<line x1="${right - 28}" y1="${headerY - 6}" x2="${right}" y2="${headerY - 6}" stroke="${red}" stroke-dasharray="6 4"/>` : ""}<text x="${capLifted ? right - 38 : right}" y="${headerY}" text-anchor="end" font-size="${share.labelSize}" fill="${red}">1 Jan 2027 Ofgem cap    ${cap} p/kWh</text>`)
    );
  }
  const labels =
    ticks.map((n) => `<span class="ytick" style="top:${y(n) / 2.88}%">${n}</span>`).join("") +
    axis
      .map(
        ({ x, label, date, edge, minor }) =>
          `<span class="xtick ${edge}${minor ? " minor" : ""}" style="left:${x / 7.2}%">${label}${date ? `<span>${date}</span>` : ""}</span>`,
      )
      .join("");
  return `<div class="plot" role="group" data-periods="${periods}"${points.length ? ' tabindex="0" aria-label="Inspect recorded wholesale prices. Use left and right arrow keys."' : ""}>
    ${svg}${labels}
    ${capExpired ? "" : `<div class="reference" style="top:${y(cap) / 2.88}%"><span>1 Jan 2027 Ofgem cap</span><span>${cap} p/kWh</span></div>`}
    ${!points.length ? '<span class="empty">No prices in this range</span>' : ""}
    <div class="crosshair" aria-hidden="true" style="top:${split ? 25 : 12.5}%" hidden></div>
    <output hidden></output></div>`;
}
