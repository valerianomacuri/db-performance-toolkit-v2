import { Client } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const SCALE = parseFloat(process.env.SCALE || "0.02");

const PRODUCTS    = Math.floor(1_000_000 * SCALE);   // 20 000 @ 0.02
const STOCKS      = Math.floor(10_000_000 * SCALE);  // 200 000
const ORDER_ITEMS = Math.floor(50_000_000 * SCALE);  // 1 000 000
const REVIEWS     = Math.floor(10_000_000 * SCALE);  // 200 000
const FAVORITES   = Math.floor(20_000_000 * SCALE);  // 400 000

const POPULAR_FRAC = 0.01; // top 1% are "popular"
const POPULAR_PROB = 0.70; // 70% of rows go to the popular pool

const BATCH = 1_000_000; // max rows per single INSERT

const client = new Client({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  user: process.env.DB_USER || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME || "lab_db",
  statement_timeout: 0,
  query_timeout: 0,
});

function log(msg: string) {
  process.stdout.write(`[seed] ${msg}\n`);
}

async function run() {
  await client.connect();
  log(`SCALE=${SCALE}`);
  log(`Products=${PRODUCTS}  Stocks=${STOCKS}  OrderItems=${ORDER_ITEMS}  Reviews=${REVIEWS}  Favorites=${FAVORITES}`);

  // ── idempotent: wipe everything ──────────────────────────────────────────
  log("Truncating all tables…");
  await client.query(`
    TRUNCATE TABLE favorites, reviews, order_items, stocks, products
    RESTART IDENTITY CASCADE
  `);

  // ── session-level perf tweaks ─────────────────────────────────────────────
  await client.query(`SET synchronous_commit = off`);
  await client.query(`SET session_replication_role = replica`); // disables FK triggers

  // ── products ──────────────────────────────────────────────────────────────
  log(`Inserting ${PRODUCTS} products…`);
  await client.query(`
    INSERT INTO products (name, price)
    SELECT
      'product-' || gs || '-' || left(md5(random()::text), 8),
      round((random() * 999 + 1)::numeric, 2)
    FROM generate_series(1, $1) gs
  `, [PRODUCTS]);

  // ── stocks (roughly uniform: each product gets ~STOCKS/PRODUCTS entries) ──
  log(`Inserting ${STOCKS} stock rows…`);
  await insertBatched(
    `INSERT INTO stocks (product_id, quantity)
     SELECT
       1 + floor(random() * $1)::bigint,
       1 + floor(random() * 1000)::int
     FROM generate_series(1, $2)`,
    STOCKS
  );

  // ── order_items (skewed: 70% → top 1%) ────────────────────────────────────
  log(`Inserting ${ORDER_ITEMS} order_items rows (skewed)…`);
  const popularPool = Math.max(1, Math.floor(PRODUCTS * POPULAR_FRAC));
  await insertBatched(
    `INSERT INTO order_items (product_id, quantity)
     SELECT
       CASE WHEN random() < ${POPULAR_PROB}
         THEN 1 + floor(random() * ${popularPool})::bigint
         ELSE 1 + floor(random() * $1)::bigint
       END,
       1 + floor(random() * 10)::int
     FROM generate_series(1, $2)`,
    ORDER_ITEMS
  );

  // ── reviews (skewed: 60% → top 5%) ───────────────────────────────────────
  log(`Inserting ${REVIEWS} review rows (skewed)…`);
  const popularPool5 = Math.max(1, Math.floor(PRODUCTS * 0.05));
  await insertBatched(
    `INSERT INTO reviews (product_id, rating)
     SELECT
       CASE WHEN random() < 0.6
         THEN 1 + floor(random() * ${popularPool5})::bigint
         ELSE 1 + floor(random() * $1)::bigint
       END,
       1 + floor(random() * 5)::int
     FROM generate_series(1, $2)`,
    REVIEWS
  );

  // ── favorites (skewed: 50% → top 10%) ────────────────────────────────────
  log(`Inserting ${FAVORITES} favorite rows (skewed)…`);
  const popularPool10 = Math.max(1, Math.floor(PRODUCTS * 0.10));
  await insertBatched(
    `INSERT INTO favorites (product_id)
     SELECT
       CASE WHEN random() < 0.5
         THEN 1 + floor(random() * ${popularPool10})::bigint
         ELSE 1 + floor(random() * $1)::bigint
       END
     FROM generate_series(1, $2)`,
    FAVORITES
  );

  // ── restore FK triggers ───────────────────────────────────────────────────
  await client.query(`SET session_replication_role = DEFAULT`);

  // ── vacuum analyze ────────────────────────────────────────────────────────
  log("Running VACUUM ANALYZE on all tables (planner statistics)…");
  for (const table of ["products", "stocks", "order_items", "reviews", "favorites"]) {
    log(`  VACUUM ANALYZE ${table}…`);
    await client.query(`VACUUM ANALYZE ${table}`);
  }

  await client.end();
  log("Done ✓");
  log("");
  log("Row counts (approximate):");
  log(`  products    ${PRODUCTS.toLocaleString()}`);
  log(`  stocks      ${STOCKS.toLocaleString()}`);
  log(`  order_items ${ORDER_ITEMS.toLocaleString()}`);
  log(`  reviews     ${REVIEWS.toLocaleString()}`);
  log(`  favorites   ${FAVORITES.toLocaleString()}`);
}

async function insertBatched(sqlTemplate: string, total: number) {
  let sent = 0;
  while (sent < total) {
    const batchSize = Math.min(BATCH, total - sent);
    await client.query(sqlTemplate, [PRODUCTS, batchSize]);
    sent += batchSize;
    if (total > BATCH) {
      log(`  … ${sent.toLocaleString()} / ${total.toLocaleString()}`);
    }
  }
}

run().catch((err) => {
  console.error("[seed] Fatal error:", err);
  process.exit(1);
});
