import { minute } from "./archive.ts";
import { unitId, windUnit } from "./wind-farms.ts";

type Segment = { unit: string; from: number; to: number; a: number; b: number };
type Instruction = Segment & { at: number; number: number; flagged: boolean };
type UnitInfo = { name: string | null; fuel: string | null };

function profile(row: Record<string, unknown>): Segment | null {
  const unit = unitId(row),
    timeFrom = row["timeFrom"],
    timeTo = row["timeTo"],
    a = row["levelFrom"],
    b = row["levelTo"];
  if (
    !unit ||
    typeof timeFrom !== "string" ||
    typeof timeTo !== "string" ||
    typeof a !== "number" ||
    !Number.isFinite(a) ||
    typeof b !== "number" ||
    !Number.isFinite(b)
  )
    return null;
  const from = Date.parse(timeFrom),
    to = Date.parse(timeTo);
  return Number.isFinite(from) && Number.isFinite(to) && from <= to ? { unit, from, to, a, b } : null;
}

export function instructions(rows: Record<string, unknown>[], now: number) {
  const instructionsBySegment = new Map<string, Instruction>();
  for (const row of rows) {
    const segment = profile(row),
      time = row["acceptanceTime"],
      number = row["acceptanceNumber"],
      flagged = row["soFlag"];
    if (!segment || typeof time !== "string" || typeof number !== "number" || typeof flagged !== "boolean") return null;
    const at = Date.parse(time);
    if (!Number.isFinite(at) || !Number.isSafeInteger(number)) return null;
    if (at > now || segment.from === segment.to) continue;
    const key = JSON.stringify([segment.unit, at, number, segment.from, segment.to]);
    const prior = instructionsBySegment.get(key);
    if (prior && (prior.a !== segment.a || prior.b !== segment.b || prior.flagged !== flagged)) return null;
    instructionsBySegment.set(key, { ...segment, at, number, flagged });
  }
  return [...instructionsBySegment.values()];
}

export function notifications(rows: Record<string, unknown>[]) {
  const result = new Map<string, Segment>();
  for (const row of rows) {
    const segment = profile(row);
    if (segment && segment.from < segment.to) result.set(JSON.stringify(segment), segment);
  }
  return [...result.values()];
}

function levelAt(segment: Segment, at: number) {
  return segment.a + ((segment.b - segment.a) * (at - segment.from)) / (segment.to - segment.from);
}

function heldMwh(a: number, b: number, hours: number) {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  if (high <= 0) return 0;
  if (low >= 0) return ((high + low) / 2) * hours;
  // Where the profiles cross, only the triangular area above accepted output counts.
  return ((high / 2) * high * hours) / (high - low);
}

export function heldEnergy(
  accepted: Instruction[],
  planned: Segment[],
  units: Map<string, UnitInfo>,
  from: number,
  to: number,
) {
  const byUnit = new Map<string, Instruction[]>();
  for (const segment of accepted) {
    if (segment.from >= to || segment.to <= from) continue;
    const group = byUnit.get(segment.unit);
    if (group) group.push(segment);
    else byUnit.set(segment.unit, [segment]);
  }
  const plansByUnit = new Map<string, Segment[]>();
  for (const plan of planned) {
    if (!byUnit.has(plan.unit) || plan.from >= to || plan.to <= from) continue;
    const group = plansByUnit.get(plan.unit);
    if (group) group.push(plan);
    else plansByUnit.set(plan.unit, [plan]);
  }
  const counted = new Set<string>();
  const rows = [];
  let missing = false,
    windMissing = false,
    total = 0,
    wind = 0,
    sampleAt = 0;
  for (const [unit, segments] of byUnit) {
    if (!segments.some((segment) => segment.flagged)) continue;
    const info = units.get(unit);
    const mapped = windUnit(unit);
    const fuel = info?.fuel ?? mapped?.elexonFuelType ?? null;
    const plans = plansByUnit.get(unit) ?? [];
    const boundaries = new Set([from, to]);
    for (const segment of [...segments, ...plans]) {
      if (segment.from > from && segment.from < to) boundaries.add(segment.from);
      if (segment.to > from && segment.to < to) boundaries.add(segment.to);
    }
    const breaks = [...boundaries].toSorted((a, b) => a - b);
    const newest = segments.toSorted((a, b) => b.at - a.at || b.number - a.number);
    let mwh = 0;
    for (let i = 1; i < breaks.length; i++) {
      const start = breaks[i - 1],
        end = breaks[i];
      if (start === undefined || end === undefined) continue;
      const instruction = newest.find((segment) => segment.from <= start && segment.to >= end);
      if (!instruction?.flagged) continue;
      sampleAt = Math.max(sampleAt, instruction.at);
      const baseline = plans.filter((plan) => plan.from <= start && plan.to >= end);
      const plan = baseline[0];
      if (!plan || baseline.length !== 1) {
        missing = true;
        if (!fuel || fuel === "WIND") windMissing = true;
        continue;
      }
      if (!fuel) windMissing = true;
      const a = levelAt(plan, start) - levelAt(instruction, start);
      const b = levelAt(plan, end) - levelAt(instruction, end);
      const energy = heldMwh(a, b, (end - start) / (60 * minute));
      if (energy > 0) {
        mwh += energy;
        counted.add(JSON.stringify([unit, instruction.at, instruction.number]));
      }
    }
    if (mwh > 0) {
      total += mwh;
      if (fuel === "WIND") wind += mwh;
      rows.push({
        unit,
        name: mapped?.name ?? info?.name ?? null,
        ...(mapped && { group: mapped.group, kind: mapped.kind }),
        fuel,
        averageMw: (mwh * 60 * minute) / (to - from),
        mwh,
      });
    }
  }
  return {
    mwh: missing && total === 0 ? null : total,
    windMwh: windMissing && wind === 0 ? null : wind,
    partial: missing,
    windPartial: windMissing,
    acceptances: counted.size,
    units: rows.toSorted((a, b) => b.mwh - a.mwh || a.unit.localeCompare(b.unit)),
    sampleAt,
  };
}

// A new unit can have a useful name in the live register before it enters the map.
function registerName(unit: string, name: string | null) {
  if (!name || name.startsWith(unit + "-")) return null;
  const label = name
    .trim()
    .replace(/,?\s+(?:unit|generator unit|module|OSP(?:[EW]| east| west)?|limited)\s*\d+$/i, "")
    .replace(/\s+(?:offshore )?(?:wind farm|wind|WF|offshore)(?: offshore)?(?:[ -]?(?:\d+|one|two))?$/i, "");
  return label && !/^[A-Z0-9_-]+$/.test(label) ? label : null;
}

export function rankWindFarms(units: ReturnType<typeof heldEnergy>["units"]) {
  const farms = new Map<string, { name: string; region: string | null; mw: number }>();
  let unassigned = 0;
  for (const unit of units) {
    if (unit.fuel !== "WIND") continue;
    const name = unit.group ?? registerName(unit.unit, unit.name);
    if (!name || unit.kind === "supplier") {
      unassigned += unit.averageMw;
      continue;
    }
    const region = windUnit(unit.unit)?.region ?? null;
    const key = name.toLowerCase();
    const farm = farms.get(key);
    if (farm) {
      farm.mw += unit.averageMw;
      farm.region ??= region;
    } else farms.set(key, { name, region, mw: unit.averageMw });
  }
  return { largest: [...farms.values()].toSorted((a, b) => b.mw - a.mw).slice(0, 5), unassigned };
}
