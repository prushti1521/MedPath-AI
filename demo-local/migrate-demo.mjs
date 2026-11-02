// Applies the existing MedPath schema to the isolated demo database only.
// Run through demo.ps1, which preloads demo-guard.mjs. Usage: [--check-only]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertDemoDatabaseUrl } from "./demo-guard.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const api = path.join(here, "..", "backend-scaffold", "backend", "node-api");
const { Client } = createRequire(path.join(api, "package.json"))("pg");
const checkOnly = process.argv.includes("--check-only");

if (process.env.MEDPATH_DEMO_ACTIVE !== "1") throw new Error("Run through demo-local\\demo.ps1 so the guard is active.");
assertDemoDatabaseUrl(process.env.DATABASE_URL);

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const query = (sql, params) => client.query(sql, params);

try {
  const identity = (await query(
    `SELECT current_database() AS database, current_user AS "user",
            (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
            current_setting('server_version') AS server_version`
  )).rows[0];
  if (identity.database !== "medpath_demo") throw new Error(`Connected to unexpected database ${identity.database}.`);
  console.log(JSON.stringify({ identity }));
  if (!checkOnly) {
    await query("SELECT pg_advisory_lock(727001)");
    const before = (await query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n;

    // Same rule as the API: schema.sql is applied only when the base tables are absent.
    const hasUsers = (await query("SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'users'")).rowCount > 0;
    if (!hasUsers) {
      const schema = readFileSync(path.join(api, "src", "db", "schema.sql"), "utf8");
      await query("BEGIN");
      try {
        await query(schema);
        await query("COMMIT");
      } catch (error) {
        await query("ROLLBACK");
        throw error;
      }
    }

    // Additive, idempotent statements mirrored from the API (reports route and appointment migration).
    for (const sql of [
      "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS location TEXT",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS original_name TEXT",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS file_mime_type TEXT",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS file_data BYTEA",
      "ALTER TABLE medical_reports ALTER COLUMN file_url DROP NOT NULL",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_status TEXT",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_error TEXT",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS page_count INTEGER",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS extracted_pages JSONB",
      "ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS extraction_warnings JSONB",
    ]) await query(sql);

    const { ensureDocumentSchema } = await import(pathToFileURL(path.join(api, "src", "documents", "schema.js")).href);
    const { vectorEnabled } = await ensureDocumentSchema(query);

    const after = (await query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n;
    const embedding = (await query(
      `SELECT format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a
       WHERE a.attrelid = 'document_chunks'::regclass AND a.attname = 'embedding' AND NOT a.attisdropped`
    )).rows[0]?.type ?? null;
    console.log(JSON.stringify({
      schemaApplied: !hasUsers,
      publicTablesBefore: before,
      publicTablesAfter: after,
      vectorEnabled,
      embeddingColumn: embedding,
    }));
  }
} finally {
  await client.end();
}
