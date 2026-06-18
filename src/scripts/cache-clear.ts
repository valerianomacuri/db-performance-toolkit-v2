import { exec } from "child_process";
import { Client } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

function arg(prefix: string, fallback: string): string {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.split("=")[1] : fallback;
}

const mode = arg("--mode=", "cold");

const DB_CONFIG = {
  host:     process.env.DB_HOST     || "localhost",
  port:     parseInt(process.env.DB_PORT || "5432", 10),
  user:     process.env.DB_USER     || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME     || "lab_db",
};

const TABLES = ["products", "stocks", "order_items", "reviews", "favorites", "product_summary"];

async function waitForPostgres(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const c = new Client(DB_CONFIG);
    try {
      await c.connect();
      await c.end();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("PostgreSQL no respondió en 60 segundos");
}

async function coldCache() {
  console.log("[cache] Reiniciando contenedor db_lab_postgres (vacía shared_buffers)...");
  await new Promise<void>((resolve, reject) => {
    exec("docker restart db_lab_postgres", (err, _stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve();
    });
  });
  process.stdout.write("[cache] Contenedor reiniciado. Esperando a PostgreSQL");
  const tick = setInterval(() => process.stdout.write("."), 500);
  try {
    await waitForPostgres();
  } finally {
    clearInterval(tick);
    process.stdout.write("\n");
  }
  console.log("[cache] Listo — cache fría. shared_buffers completamente vacío.");
  console.log("        Ejecuta tu benchmark ahora para medir el caso cold-cache.");
}

async function warmCache() {
  console.log("[cache] Cargando todas las tablas en shared_buffers con pg_prewarm...\n");
  const client = new Client(DB_CONFIG);
  await client.connect();
  try {
    await client.query("CREATE EXTENSION IF NOT EXISTS pg_prewarm");
    for (const table of TABLES) {
      const res = await client.query("SELECT pg_prewarm($1, 'buffer')", [table]);
      const blocks = res.rows[0].pg_prewarm as number;
      console.log(`  ${table.padEnd(14)} → ${String(blocks).padStart(7)} bloques  (~${(blocks * 8 / 1024).toFixed(0)} MB)`);
    }
    console.log("\n[cache] Listo — cache caliente.");
    console.log("        Los Seq Scans ahora leen de RAM (shared_buffers), no de disco.");
  } finally {
    await client.end();
  }
}

async function run() {
  if (mode === "cold") {
    await coldCache();
  } else if (mode === "warm") {
    await warmCache();
  } else {
    console.error(`Modo desconocido: "${mode}". Usa --mode=cold o --mode=warm`);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error("[cache-clear] Fatal error:", err);
  process.exit(1);
});
