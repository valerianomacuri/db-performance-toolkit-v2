import { Client } from "pg";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";

dotenv.config();

// ── Parse --name=<value> ──────────────────────────────────────────────────────
const nameArg = process.argv.find((a) => a.startsWith("--name="));
const name = nameArg ? nameArg.split("=")[1] : "unnamed";

const SCALE = parseFloat(process.env.SCALE || "0.02");
const PRODUCTS = Math.floor(1_000_000 * SCALE);
const TOP_1_PCT = Math.max(1, Math.floor(PRODUCTS * 0.01));

// Pick a popular product_id (within the top 1% pool, which has the most data)
const productId = 1 + Math.floor(Math.random() * TOP_1_PCT);

const phaseArg = process.argv.find((a) => a.startsWith("--phase="));
const phase = phaseArg ? parseInt(phaseArg.split("=")[1], 10) : 1;

const EXPLAIN_QUERY_BASELINE = `
EXPLAIN (ANALYZE, FORMAT JSON, VERBOSE, BUFFERS)
SELECT
  p.id,
  p.name,
  p.price,
  (SELECT SUM(s.quantity)  FROM stocks s      WHERE s.product_id  = p.id) AS stock,
  (SELECT COUNT(*)         FROM order_items oi WHERE oi.product_id = p.id) AS total_sales,
  (SELECT AVG(r.rating)   FROM reviews r     WHERE r.product_id  = p.id) AS average_rating,
  (SELECT COUNT(*)         FROM reviews r     WHERE r.product_id  = p.id) AS total_reviews,
  (SELECT COUNT(*)         FROM favorites f   WHERE f.product_id  = p.id) AS total_favorites
FROM products p
WHERE p.id = $1
`;

const EXPLAIN_QUERY_PHASE3 = `
EXPLAIN (ANALYZE, FORMAT JSON, VERBOSE, BUFFERS)
SELECT
  p.id,
  p.name,
  p.price,
  COALESCE(ps.stock,           0) AS stock,
  COALESCE(ps.total_sales,     0) AS total_sales,
  ps.average_rating                AS average_rating,
  COALESCE(ps.total_reviews,   0) AS total_reviews,
  COALESCE(ps.total_favorites, 0) AS total_favorites
FROM products p
LEFT JOIN product_summary ps ON ps.product_id = p.id
WHERE p.id = $1
`;

const EXPLAIN_QUERY = phase === 3 ? EXPLAIN_QUERY_PHASE3 : EXPLAIN_QUERY_BASELINE;

const client = new Client({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  user: process.env.DB_USER || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME || "lab_db",
});

async function run() {
  await client.connect();

  const result = await client.query(EXPLAIN_QUERY, [productId]);
  const planJson = result.rows[0]["QUERY PLAN"];

  await client.end();

  const timestamp = new Date().toISOString();
  const planOutput = JSON.stringify(planJson, null, 2);

  // Ensure benchmarks/ dir exists
  const benchmarksDir = path.resolve(process.cwd(), "benchmarks");
  if (!fs.existsSync(benchmarksDir)) fs.mkdirSync(benchmarksDir, { recursive: true });

  const filePath = path.join(benchmarksDir, `${name}.json`);
  fs.writeFileSync(filePath, planOutput, "utf8");

  console.log(`=== explain run: ${name} | ${timestamp} | product_id=${productId} ===\n`);
  console.log(planOutput);
  console.log(`\nSaved to: ${filePath}`);
}

run().catch((err) => {
  console.error("[explain] Fatal error:", err);
  process.exit(1);
});
