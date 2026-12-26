// @ts-check
import { sqliteAudit } from "./sqlite-audit.mjs";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function sqlite(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL",
  );
  const ddl = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  db.exec(
    ddl
      .replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS")
      .replace("CREATE UNIQUE INDEX", "CREATE UNIQUE INDEX IF NOT EXISTS"),
  );
  db.exec(
    "CREATE TRIGGER IF NOT EXISTS no_edit BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'append only'); END; CREATE TRIGGER IF NOT EXISTS no_remove BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'append only'); END;",
  );
  return {
    db,
    audit: sqliteAudit(db),
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            all() {
              return { results: stmt.all(...args) };
            },
            run() {
              return stmt.run(...args);
            },
          };
        },
      };
    },
  };
}
