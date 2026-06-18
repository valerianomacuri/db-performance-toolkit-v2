import { Client } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const SCALE = parseFloat(process.env.SCALE || "0.50");
const BATCH = 10_000;

const client = new Client({
  host:     process.env.DB_HOST     || "localhost",
  port:     parseInt(process.env.DB_PORT || "5432", 10),
  user:     process.env.DB_USER     || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME     || "lab_db",
});

async function run() {
  await client.connect();

  const { rows: [{ max_id }] } = await client.query(
    `SELECT MAX(id) AS max_id FROM products`,
  );
  const maxId = parseInt(max_id, 10);
  const totalBatches = Math.ceil(maxId / BATCH);

  console.log(`[backfill] max product_id=${maxId}  batch=${BATCH}  iterations=${totalBatches}`);

  let inserted = 0;
  for (let lo = 1; lo <= maxId; lo += BATCH) {
    const hi = lo + BATCH - 1;
    const result = await client.query(
      `INSERT INTO product_summary
         (product_id, stock, total_sales, average_rating, total_reviews, total_favorites)
       SELECT
         p.id,
         COALESCE(s.stock,           0),
         COALESCE(oi.total_sales,    0),
         r.average_rating,
         COALESCE(r.total_reviews,   0),
         COALESCE(f.total_favorites, 0)
       FROM products p
       LEFT JOIN (
         SELECT product_id, SUM(quantity) AS stock
         FROM stocks WHERE product_id BETWEEN $1 AND $2 GROUP BY product_id
       ) s  ON s.product_id  = p.id
       LEFT JOIN (
         SELECT product_id, COUNT(*) AS total_sales
         FROM order_items WHERE product_id BETWEEN $1 AND $2 GROUP BY product_id
       ) oi ON oi.product_id = p.id
       LEFT JOIN (
         SELECT product_id, AVG(rating) AS average_rating, COUNT(*) AS total_reviews
         FROM reviews WHERE product_id BETWEEN $1 AND $2 GROUP BY product_id
       ) r  ON r.product_id  = p.id
       LEFT JOIN (
         SELECT product_id, COUNT(*) AS total_favorites
         FROM favorites WHERE product_id BETWEEN $1 AND $2 GROUP BY product_id
       ) f  ON f.product_id  = p.id
       WHERE p.id BETWEEN $1 AND $2`,
      [lo, hi],
    );

    inserted += result.rowCount ?? 0;
    const batch = Math.ceil(lo / BATCH);
    const pct = ((batch / totalBatches) * 100).toFixed(1);
    process.stdout.write(`\r[backfill] lote ${batch}/${totalBatches}  (${pct}%)  rows=${inserted}`);
  }

  console.log(`\n[backfill] Listo — ${inserted} filas insertadas en product_summary.`);
  await client.end();
}

run().catch((err) => {
  console.error("[backfill] Fatal error:", err);
  process.exit(1);
});
