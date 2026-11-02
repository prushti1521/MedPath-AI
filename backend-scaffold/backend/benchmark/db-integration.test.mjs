import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(new URL("../node-api/package.json", import.meta.url));
const { Client } = require("pg");

const databaseUrl = process.env.BENCHMARK_DATABASE_URL;
const safeToRun = process.env.MEDPATH_BENCHMARK_DISPOSABLE === "1" && Boolean(databaseUrl);
const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const reportA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const reportB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("isolated PostgreSQL document pipeline integration", { skip: !safeToRun && "Set BENCHMARK_DATABASE_URL to a disposable medpath_benchmark database and MEDPATH_BENCHMARK_DISPOSABLE=1." }, async (t) => {
  const parsedUrl = new URL(databaseUrl);
  const targetName = parsedUrl.pathname.replace(/^\//, "");
  // CI uses medpath_benchmark; the local Demo Day container is the only other accepted target.
  const isLocalDemoContainer = targetName === "medpath_demo" && parsedUrl.hostname === "127.0.0.1" && parsedUrl.port === "55432";
  assert.ok(targetName === "medpath_benchmark" || isLocalDemoContainer, "refusing to write anywhere except a disposable benchmark database");

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const actualDatabase = await client.query("SELECT current_database() AS name");
  assert.equal(actualDatabase.rows[0].name, targetName, "refusing to use an unexpected database");

  const schema = `benchmark_${crypto.randomBytes(6).toString("hex")}`;
  const query = (sql, params = []) => client.query(sql, params);
  try {
    await query(`CREATE SCHEMA "${schema}"`);
    // public stays on the path only so an existing pgvector type resolves; every table is created in the temporary schema first.
    await query(`SET search_path TO "${schema}", public`);
    await query("CREATE TABLE users (id UUID PRIMARY KEY)");
    await query(`CREATE TABLE medical_reports (
      id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_url TEXT NOT NULL,
      report_type TEXT,
      extracted_summary JSONB,
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    for (const sql of [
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
    await query("INSERT INTO users (id) VALUES ($1), ($2)", [ownerA, ownerB]);
    await query(
      `INSERT INTO medical_reports (id, user_id, file_url, original_name, file_data, processing_status)
       VALUES ($1, $2, NULL, 'fictional-a.pdf', decode('25504446', 'hex'), 'pending'),
              ($3, $4, NULL, 'fictional-b.pdf', decode('25504446', 'hex'), 'completed')`,
      [reportA, ownerA, reportB, ownerB]
    );

    const [{ ensureDocumentSchema, resetDocumentSchemaCache }, { indexReportChunks }, { retrieveChunks }, { processReport }] = await Promise.all([
      import("../node-api/src/documents/schema.js"),
      import("../node-api/src/documents/indexer.js"),
      import("../node-api/src/documents/retrieval.js"),
      import("../node-api/src/documents/processor.js"),
    ]);
    resetDocumentSchemaCache();
    const schemaResult = await ensureDocumentSchema(query);
    const cols = await query("SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'medical_reports'", [schema]);
    for (const column of ["original_name", "file_data", "processing_status", "extracted_pages", "extraction_warnings"]) {
      assert.ok(cols.rows.some((row) => row.column_name === column), `additive migration did not add ${column}`);
    }

    const pages = [
      { page_number: 1, method: "text-layer", text: "Fictional marker value: 6.1 units." },
      { page_number: 2, method: "text-layer", text: "Fictional follow-up interval: 14 days." },
    ];
    const vectorFor = (index) => Array.from({ length: 384 }, (_, dimension) => Number(dimension === index));
    const deterministicEmbed = async (texts) => texts.map((_, index) => vectorFor(index));
    await indexReportChunks(
      { reportId: reportA, userId: ownerA, pages, filename: "fictional-a.pdf" },
      { query, embed: deterministicEmbed }
    );
    await indexReportChunks(
      { reportId: reportB, userId: ownerB, pages: [{ ...pages[0], text: "Fictional marker value: 99.9 units." }], filename: "fictional-b.pdf" },
      { query, embed: deterministicEmbed }
    );
    const retrieved = await retrieveChunks(
      { userId: ownerA, reportIds: [reportA, reportB], question: "What is the fictional marker value?", k: 5 },
      { query, vectorEnabled: false }
    );
    assert.equal(retrieved.mode, "lexical");
    assert.ok(retrieved.chunks.length > 0);
    assert.ok(retrieved.chunks.every((chunk) => chunk.report_id === reportA));
    assert.equal(retrieved.chunks[0].page_number, 1);

    if (process.env.MEDPATH_REQUIRE_PGVECTOR === "1") {
      assert.equal(schemaResult.vectorEnabled, true, "CI requires the pgvector extension and vector schema");
    }

    if (schemaResult.vectorEnabled) {
      await t.test("384-dimensional pgvector schema and owner-scoped similarity retrieval", async () => {
        const vectorColumn = await query(
          `SELECT a.atttypmod AS dimensions, format_type(a.atttypid, a.atttypmod) AS type
           FROM pg_attribute a
           WHERE a.attrelid = 'document_chunks'::regclass AND a.attname = 'embedding' AND NOT a.attisdropped`
        );
        assert.equal(vectorColumn.rows[0].dimensions, 384);
        assert.equal(vectorColumn.rows[0].type, "vector(384)");
        const extension = await query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
        assert.equal(extension.rowCount, 1);

        await query(
          `UPDATE document_chunks SET embedding = $3::vector
           WHERE report_id = $1 AND user_id = $2 AND chunk_index = $4`,
          [reportA, ownerA, `[${vectorFor(0).join(",")}]`, 0]
        );
        await query(
          `UPDATE document_chunks SET embedding = $3::vector
           WHERE report_id = $1 AND user_id = $2 AND chunk_index = $4`,
          [reportA, ownerA, `[${vectorFor(1).join(",")}]`, 1]
        );
        const nearest = await query(
          `SELECT page_number FROM document_chunks
           WHERE user_id = $1 AND report_id = ANY($2::uuid[]) AND embedding IS NOT NULL
           ORDER BY embedding <=> $3::vector LIMIT 2`,
          [ownerA, [reportA, reportB], `[${vectorFor(1).join(",")}]`]
        );
        assert.equal(nearest.rows[0].page_number, 2, "cosine distance should rank the matching vector first");

        const semantic = await retrieveChunks(
          { userId: ownerA, reportIds: [reportA, reportB], question: "marker", k: 5 },
          { query, vectorEnabled: true, embedQuery: async () => vectorFor(1) }
        );
        assert.equal(semantic.mode, "hybrid");
        assert.ok(semantic.chunks.every((chunk) => chunk.report_id === reportA));
        assert.ok(semantic.chunks.some((chunk) => chunk.page_number === 2));
        t.diagnostic(`pgvector ${extension.rows[0].extversion}; vector(384) cosine query passed. No approximate vector index is configured; this validates exact similarity ordering.`);
      });
    } else t.diagnostic("pgvector extension unavailable; vector SQL was not run.");

    let extractionCount = 0;
    const extract = async () => {
      extractionCount++;
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { pages, warnings: [] };
    };
    const run = () => processReport({ reportId: reportA, userId: ownerA }, {
      query, extract, afterExtract: (job) => indexReportChunks(job, { query }),
    });
    const claims = await Promise.all([run(), run()]);
    assert.equal(claims.filter((claim) => claim.claimed).length, 1, "an atomic DB claim must admit one worker only");
    assert.equal(extractionCount, 1);

    const reportDelete = await query("DELETE FROM medical_reports WHERE id = $1 AND user_id = $2", [reportA, ownerA]);
    assert.equal(reportDelete.rowCount, 1);
    const chunksAfterDelete = await query("SELECT count(*)::int AS count FROM document_chunks WHERE report_id = $1", [reportA]);
    assert.equal(chunksAfterDelete.rows[0].count, 0, "chunk FK must cascade on report deletion");

    assert.ok(cols.rows.length > 0);
    t.diagnostic(`Validated additive migrations, chunk indexing, lexical Recall@5 query, ownership predicates, atomic claim, and delete cascade. pgvector enabled: ${schemaResult.vectorEnabled}.`);
    resetDocumentSchemaCache();
  } finally {
    await client.query("SET search_path TO public");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});
