import { Client } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const resetFlag = process.argv.includes("--reset");

const client = new Client({
  host:     process.env.DB_HOST     || "localhost",
  port:     parseInt(process.env.DB_PORT || "5432", 10),
  user:     process.env.DB_USER     || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME     || "lab_db",
});

async function run() {
  await client.connect();

  // pg_stat_statements requiere shared_preload_libraries — falla claro si no está activo
  try {
    await client.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  } catch (err) {
    console.error("[stats] No se pudo activar pg_stat_statements.");
    console.error('        Ejecuta "docker compose restart postgres" y vuelve a intentarlo.');
    console.error(`        Detalle: ${(err as Error).message}`);
    await client.end();
    process.exit(1);
  }

  if (resetFlag) {
    await client.query("SELECT pg_stat_statements_reset()");
    console.log("[stats] Contadores reseteados.");
    console.log("        Corre tu benchmark ahora y luego ejecuta 'npm run db:stats' de nuevo.\n");
    await client.end();
    return;
  }

  const result = await client.query(`
    SELECT
      calls,
      ROUND(mean_exec_time::numeric, 2)   AS mean_ms,
      ROUND(stddev_exec_time::numeric, 2) AS stddev_ms,
      ROUND(total_exec_time::numeric, 0)  AS total_ms,
      rows,
      shared_blks_hit  AS buf_hit,
      shared_blks_read AS disk_read,
      LEFT(regexp_replace(query, '\\s+', ' ', 'g'), 130) AS query_preview
    FROM pg_stat_statements
    WHERE query ILIKE ANY(ARRAY[
        '%products%', '%order_items%', '%stocks%', '%reviews%', '%favorites%'
    ])
      AND query NOT ILIKE '%pg_stat%'
      AND query NOT ILIKE '%typeorm%'
    ORDER BY mean_exec_time DESC
    LIMIT 10
  `);

  await client.end();

  if (result.rows.length === 0) {
    console.log("No se encontraron queries. Ejecuta algunos benchmarks primero.");
    return;
  }

  console.log("\n── Top queries por mean_exec_time (pg_stat_statements) ───────────────────");
  console.log("  disk_read > 0 → I/O real; los datos NO estaban en shared_buffers\n");

  result.rows.forEach((row, i) => {
    console.log(`[${i + 1}] calls=${row.calls}  mean=${row.mean_ms}ms  ±${row.stddev_ms}ms  total=${row.total_ms}ms`);
    console.log(`    buf_hit=${row.buf_hit}  disk_read=${row.disk_read}  rows=${row.rows}`);
    console.log(`    ${row.query_preview.trim()}`);
    console.log();
  });
}

run().catch((err) => {
  console.error("[stats] Fatal error:", err);
  process.exit(1);
});
