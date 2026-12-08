import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const directory = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(directory, "schema.sql"), "utf8");

export function createDatabase(databasePath) {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const database = new Database(databasePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.exec(schema);

  database.pragma("wal_checkpoint(TRUNCATE)");
  return database;
}
