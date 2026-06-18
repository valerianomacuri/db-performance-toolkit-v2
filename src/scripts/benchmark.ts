import * as dotenv from "dotenv";

dotenv.config();

// ── Parse CLI args ────────────────────────────────────────────────────────────
function arg(prefix: string, fallback: string): string {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.split("=")[1] : fallback;
}

const N = parseInt(arg("--requests=", "30"), 10);
const label = arg("--label=", "run");

const SCALE = parseFloat(process.env.SCALE || "0.02");
const PRODUCTS = Math.floor(1_000_000 * SCALE);
const TOP_1_PCT = Math.max(1, Math.floor(PRODUCTS * 0.01));
const PORT = process.env.APP_PORT || "3000";
const BASE_URL = `http://localhost:${PORT}`;

function pickId(): number {
  // 50% popular (top 1%), 50% random across all products
  return Math.random() < 0.5
    ? 1 + Math.floor(Math.random() * TOP_1_PCT)
    : 1 + Math.floor(Math.random() * PRODUCTS);
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

async function run() {
  console.log(`\nBenchmark [${label}]  requests=${N}  mix=50% popular / 50% random`);
  console.log(`Hitting: ${BASE_URL}/products/:id/detail\n`);

  const timings: number[] = [];
  const errors: number[] = [];

  for (let i = 0; i < N; i++) {
    const id = pickId();
    const start = performance.now();
    try {
      const res = await fetch(`${BASE_URL}/products/${id}/detail`);
      await res.json();
      const elapsed = performance.now() - start;
      timings.push(elapsed);
      process.stdout.write(`  [${i + 1}/${N}] id=${id}  ${elapsed.toFixed(1)}ms\n`);
    } catch (err) {
      const elapsed = performance.now() - start;
      errors.push(elapsed);
      process.stdout.write(`  [${i + 1}/${N}] id=${id}  ERROR: ${(err as Error).message}\n`);
    }
  }

  if (timings.length === 0) {
    console.error("\nAll requests failed. Is the app running?");
    process.exit(1);
  }

  timings.sort((a, b) => a - b);

  const mean = timings.reduce((a, b) => a + b, 0) / timings.length;

  console.log(`\n── Results [${label}] ──────────────────────────────`);
  console.log(`  Successful requests : ${timings.length} / ${N}`);
  console.log(`  Failed requests     : ${errors.length}`);
  console.log(`  min   : ${timings[0].toFixed(2)} ms`);
  console.log(`  mean  : ${mean.toFixed(2)} ms`);
  console.log(`  p50   : ${percentile(timings, 50).toFixed(2)} ms`);
  console.log(`  p95   : ${percentile(timings, 95).toFixed(2)} ms`);
  console.log(`  p99   : ${percentile(timings, 99).toFixed(2)} ms`);
  console.log(`  max   : ${timings[timings.length - 1].toFixed(2)} ms`);
  console.log(`─────────────────────────────────────────────────────\n`);
}

run().catch((err) => {
  console.error("[benchmark] Fatal error:", err);
  process.exit(1);
});
