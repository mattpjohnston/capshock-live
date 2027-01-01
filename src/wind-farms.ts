import records from "./wind-farms.json" with { type: "json" };

const byId = new Map<string, (typeof records)[number]>();
for (const record of records) {
  if (record.bmUnit) byId.set(record.bmUnit, record);
  byId.set(record.nationalGridBmUnit, record);
  for (const alias of record.aliases ?? []) byId.set(alias, record);
}

export function windUnit(id: string) {
  return byId.get(id);
}

// Join acceptances and plans by unit before deduplicating. Farm groups can contain
// multiple units with different instructions, so group only after computing energy.
export function unitId(row: Record<string, unknown>) {
  const id = row["elexonBmUnit"] ?? row["bmUnit"] ?? row["nationalGridBmUnit"];
  if (typeof id !== "string" || !id) return null;
  return windUnit(id)?.bmUnit ?? id;
}
