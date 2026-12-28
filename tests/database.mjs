import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

export function database(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .toSorted()) {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }

  return {
    prepare(sql) {
      const statement = db.prepare(sql);
      function bind(...values) {
        return {
          bind,
          first: (key) => {
            const row = statement.get(...values);
            return (key ? row?.[key] : row) ?? null;
          },
          all: () => ({ success: true, results: statement.all(...values) }),
          run: () => ({ success: true, meta: statement.run(...values) }),
        };
      }
      return bind();
    },
    batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.all());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
