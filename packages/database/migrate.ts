import "dotenv/config";
import { Client } from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const root = "packages/database/migrations";
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(183450)");
  await client.query(
    "CREATE TABLE IF NOT EXISTS qf_migrations (name text PRIMARY KEY,digest text NOT NULL)",
  );
  for (const name of readdirSync(root).sort()) {
    const sql = readFileSync(root + "/" + name + "/migration.sql", "utf8");
    const digest = createHash("sha256").update(sql).digest("hex");
    const { rows } = await client.query(
      "SELECT digest FROM qf_migrations WHERE name=$1",
      [name],
    );
    if (rows.length) {
      if (rows[0].digest !== digest) throw Error("Modified migration " + name);
      continue;
    }
    await client.query(sql);
    await client.query("INSERT INTO qf_migrations VALUES ($1,$2)", [
      name,
      digest,
    ]);
    console.log("Applied", name);
  }
  await client.query("COMMIT");
} finally {
  await client.end();
}
