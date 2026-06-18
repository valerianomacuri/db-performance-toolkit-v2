import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";

dotenv.config();

// ── Parse CLI args ────────────────────────────────────────────────────────────
function arg(prefix: string, fallback: string): string {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.split("=")[1] : fallback;
}

const N          = parseInt(arg("--requests=",   "30"), 10);
const label      = arg("--label=", "run");
const CONCURRENT = parseInt(arg("--concurrent=", "1"),  10);

const SCALE    = parseFloat(process.env.SCALE || "0.50");
const PRODUCTS = Math.floor(1_000_000 * SCALE);
const TOP_1PCT = Math.max(1, Math.floor(PRODUCTS * 0.01));
const BASE_URL = `http://localhost:${process.env.APP_PORT || "3000"}`;

function pickId(): number {
  return Math.random() < 0.5
    ? 1 + Math.floor(Math.random() * TOP_1PCT)    // popular (top 1%)
    : 1 + Math.floor(Math.random() * PRODUCTS);   // random
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

type RequestResult = { ok: boolean; elapsed: number; id: number; err?: string };

async function runRequest(): Promise<RequestResult> {
  const id = pickId();
  const start = performance.now();
  try {
    const res = await fetch(`${BASE_URL}/products/${id}/detail`);
    await res.json();
    return { ok: true, elapsed: performance.now() - start, id };
  } catch (err) {
    return { ok: false, elapsed: performance.now() - start, id, err: (err as Error).message };
  }
}

function logResult(r: RequestResult, completed: number) {
  if (r.ok) {
    process.stdout.write(`  [${completed}/${N}] id=${r.id}  ${r.elapsed.toFixed(1)}ms\n`);
  } else {
    process.stdout.write(`  [${completed}/${N}] id=${r.id}  ERROR: ${r.err}\n`);
  }
}

async function run() {
  const modeLabel = CONCURRENT > 1 ? `concurrent=${CONCURRENT}` : "sequential";
  console.log(`\nBenchmark [${label}]  requests=${N}  ${modeLabel}  mix=50% popular / 50% random`);
  console.log(`Hitting: ${BASE_URL}/products/:id/detail\n`);

  const timings: number[] = [];
  const errors:  number[] = [];
  let completed = 0;

  if (CONCURRENT === 1) {
    for (let i = 0; i < N; i++) {
      const r = await runRequest();
      completed++;
      logResult(r, completed);
      (r.ok ? timings : errors).push(r.elapsed);
    }
  } else {
    const batches = Math.ceil(N / CONCURRENT);
    for (let b = 0; b < batches; b++) {
      const batchSize = Math.min(CONCURRENT, N - b * CONCURRENT);
      const results = await Promise.all(Array.from({ length: batchSize }, runRequest));
      for (const r of results) {
        completed++;
        logResult(r, completed);
        (r.ok ? timings : errors).push(r.elapsed);
      }
    }
  }

  if (timings.length === 0) {
    console.error("\nAll requests failed. Is the app running?");
    process.exit(1);
  }

  timings.sort((a, b) => a - b);
  const mean = timings.reduce((a, b) => a + b, 0) / timings.length;

  const stats = {
    min:  timings[0],
    mean,
    p50:  percentile(timings, 50),
    p95:  percentile(timings, 95),
    p99:  percentile(timings, 99),
    max:  timings[timings.length - 1],
  };

  console.log(`\n── Results [${label}] ──────────────────────────────`);
  console.log(`  Successful requests : ${timings.length} / ${N}`);
  console.log(`  Failed requests     : ${errors.length}`);
  console.log(`  min   : ${stats.min.toFixed(2)} ms`);
  console.log(`  mean  : ${stats.mean.toFixed(2)} ms`);
  console.log(`  p50   : ${stats.p50.toFixed(2)} ms`);
  console.log(`  p95   : ${stats.p95.toFixed(2)} ms`);
  console.log(`  p99   : ${stats.p99.toFixed(2)} ms`);
  console.log(`  max   : ${stats.max.toFixed(2)} ms`);
  console.log(`─────────────────────────────────────────────────────\n`);

  const fmt = (ms: number) => `${ms.toFixed(1)}ms`;
  const timestamp = new Date().toISOString();
  const modeStr = CONCURRENT > 1 ? `concurrent=${CONCURRENT}` : "sequential";
  const markdown = [
    `# ${label}`,
    ``,
    `**Fecha:** ${timestamp} · **Requests:** ${N} · **Mode:** ${modeStr}`,
    ``,
    `| OK | Failed | min | mean | p50 | p95 | p99 | max |`,
    `|----|--------|-----|------|-----|-----|-----|-----|`,
    `| ${timings.length} | ${errors.length} | ${fmt(stats.min)} | ${fmt(stats.mean)} | ${fmt(stats.p50)} | ${fmt(stats.p95)} | ${fmt(stats.p99)} | ${fmt(stats.max)} |`,
    ``,
  ].join("\n");

  const benchmarksDir = path.resolve(process.cwd(), "benchmarks");
  if (!fs.existsSync(benchmarksDir)) fs.mkdirSync(benchmarksDir, { recursive: true });

  const filePath = path.join(benchmarksDir, `${label}.md`);
  fs.writeFileSync(filePath, markdown, "utf8");
  console.log(`Saved to: ${filePath}`);
}

run().catch((err) => {
  console.error("[benchmark] Fatal error:", err);
  process.exit(1);
});
