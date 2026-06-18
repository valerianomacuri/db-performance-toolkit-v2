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

const EXPLAIN_QUERY = `
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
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
  const lines: string[] = result.rows.map((r: any) => r["QUERY PLAN"]);
  const plan = lines.join("\n");

  await client.end();

  const timestamp = new Date().toISOString();
  const header = `=== explain run: ${name} | ${timestamp} | product_id=${productId} ===\n\n`;
  const output = header + plan + "\n";

  // Ensure benchmarks/ dir exists
  const benchmarksDir = path.resolve(process.cwd(), "benchmarks");
  if (!fs.existsSync(benchmarksDir)) fs.mkdirSync(benchmarksDir, { recursive: true });

  const filePath = path.join(benchmarksDir, `${name}.txt`);
  fs.writeFileSync(filePath, output, "utf8");

  console.log(output);
  console.log(`\nSaved to: ${filePath}`);
}

run().catch((err) => {
  console.error("[explain] Fatal error:", err);
  process.exit(1);
});
