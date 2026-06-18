# DB Performance Toolkit

Laboratorio local para practicar optimización de consultas PostgreSQL fase por fase. Reproduce una query con `N+1` subqueries correlacionadas sobre tablas sin índices en las FK, mide el impacto con `EXPLAIN (ANALYZE, BUFFERS)` y benchmark HTTP, y aplica las optimizaciones de forma incremental.

**Stack:** Node.js 18 + NestJS · PostgreSQL 16 (Docker) · TypeORM (migraciones) · SQL crudo vía QueryRunner

---

## Prerrequisitos

- [Node.js 18+](https://nodejs.org/) y npm
- [Docker Desktop](https://www.docker.com/products/docker-desktop/)

---

## Quick Start

```bash
# 1. Levanta PostgreSQL
docker compose up -d

# 2. Instala dependencias
npm install

# 3. Crea el schema (5 tablas, solo PKs — sin índices en product_id)
npm run migration:run

# 4. Genera datos (~45.5 M filas con SCALE=0.50, tarda 20–40 min)
npm run db:seed

# 5. Levanta la app NestJS (terminal separada)
npm run start:dev

# 6. Verifica el endpoint
curl localhost:3000/products/1/detail
```

> Después de cualquier cambio en `docker-compose.yml` ejecuta `docker compose restart postgres`
> para recargar la configuración (el volumen de datos se conserva).

---

## Endpoint bajo prueba

```
GET /products/:id/detail
```

Query baseline — intencionalmente problemática (corregirás esto en las fases):

```sql
SELECT p.id, p.name, p.price,
  (SELECT SUM(s.quantity)  FROM stocks s      WHERE s.product_id = p.id) AS stock,
  (SELECT COUNT(*)         FROM order_items oi WHERE oi.product_id = p.id) AS total_sales,
  (SELECT AVG(r.rating)   FROM reviews r     WHERE r.product_id = p.id) AS average_rating,
  (SELECT COUNT(*)         FROM reviews r     WHERE r.product_id = p.id) AS total_reviews,
  (SELECT COUNT(*)         FROM favorites f   WHERE f.product_id = p.id) AS total_favorites
FROM products p
WHERE p.id = $1
```

---

## Comandos de medición

| Comando | Qué hace |
|---|---|
| `npm run db:explain -- --name=<etiqueta>` | `EXPLAIN (ANALYZE, FORMAT JSON, VERBOSE, BUFFERS)` sobre la query del endpoint → guarda en `benchmarks/<etiqueta>.json` (pegable en pev2 / explain.depesz.com) |
| `npm run benchmark -- --label=<etiqueta>` | 30 requests secuenciales, reporta min / mean / p50 / p95 / p99 → guarda en `benchmarks/<etiqueta>.md` |
| `npm run benchmark -- --label=X --requests=100` | N requests configurable |
| `npm run benchmark -- --label=X --concurrent=10` | N requests en paralelo (carga concurrente) |
| `npm run db:stats` | Top 10 queries por `mean_exec_time` desde `pg_stat_statements` |
| `npm run db:stats -- --reset` | Resetea contadores de stats; úsalo antes de empezar una fase para aislar su impacto |
| `npm run db:cache-clear` | Cache fría: reinicia el contenedor y vacía `shared_buffers` |
| `npm run db:cache-clear -- --mode=warm` | Cache caliente: pre-carga todas las tablas en `shared_buffers` con `pg_prewarm` |
| `npm run db:backfill-summary` | Rellena `product_summary` por lotes de 10 000 productos con progreso en consola |

Los archivos JSON del explain y los markdown del benchmark se acumulan en `benchmarks/` — no se sobreescriben si usas etiquetas distintas.

---

## Cache y estadísticas

### ¿Por qué importa el estado del cache?

Los valores de `Buffers: shared hit` y `shared read` en el EXPLAIN revelan si los datos
vinieron de RAM o de disco:

```
Buffers: shared hit=6370              ← todo desde shared_buffers (RAM): caso warm
Buffers: shared hit=42 read=6328     ← mayoría desde disco: caso cold, más realista
```

En producción, las queries populares siempre encuentran sus páginas en RAM (warm). Las
queries sobre productos poco visitados leen desde disco (cold). El laboratorio puede
reproducir ambos escenarios.

### Ciclo de medición rigurosa

```bash
# Cold cache — mide el peor caso real (dato no cacheado)
npm run db:cache-clear
npm run db:explain -- --name=fase1-cold
npm run benchmark  -- --label=fase1-cold --requests=50

# Warm cache — mide el caso steady-state de un endpoint popular
npm run db:cache-clear -- --mode=warm
npm run db:explain -- --name=fase1-warm
npm run benchmark  -- --label=fase1-warm --requests=50
```

### pg_stat_statements — estadísticas acumuladas

A diferencia del EXPLAIN que mide una ejecución, `pg_stat_statements` acumula todas las
ejecuciones y calcula `mean_exec_time`, `stddev_exec_time`, e I/O real agregado:

```bash
npm run db:stats -- --reset     # limpia contadores
npm run benchmark -- --requests=200 --label=calentamiento
npm run db:stats                # ahora ves el promedio real sobre 200 ejecuciones
```

---

## Escalar los datos

El seed usa la variable de entorno `SCALE` para ajustar el volumen. El seed es **idempotente**:
trunca y regenera todo en cada ejecución.

| `SCALE` | products | stocks | order_items | reviews | favorites | **Total** | Seed (aprox.) | Disco (aprox.) |
|---|---|---|---|---|---|---|---|---|
| `0.02` | 20 K | 200 K | 1 M | 200 K | 400 K | **1.82 M** | 30–90 s | ~200 MB |
| `0.05` | 50 K | 500 K | 2.5 M | 500 K | 1 M | **4.55 M** | 2–4 min | ~500 MB |
| `0.10` | 100 K | 1 M | 5 M | 1 M | 2 M | **9.1 M** | 4–8 min | ~1 GB |
| `0.25` | 250 K | 2.5 M | 12.5 M | 2.5 M | 5 M | **22.75 M** | 10–20 min | ~2.5 GB |
| **`0.50`** ← default | **500 K** | **5 M** | **25 M** | **5 M** | **10 M** | **45.5 M** | 20–40 min | ~5 GB |
| `1.00` | 1 M | 10 M | 50 M | 10 M | 20 M | **91 M** | 45–90 min | ~10 GB |

```bash
# Linux / Mac
SCALE=0.25 npm run db:seed

# Windows PowerShell
$env:SCALE="0.25"; npm run db:seed

# Windows CMD
set SCALE=0.25 && npm run db:seed
```

> **Nota sobre el planner a distintas escalas:** A `SCALE=0.02` los datos de `order_items`
> caben casi enteros en `shared_buffers` (256 MB), por lo que los Seq Scans parecen rápidos.
> A partir de `SCALE=0.10` los datos superan los buffers y empiezas a ver `disk_read > 0`
> en el EXPLAIN — ahí es donde el impacto de los índices y la reescritura se vuelve dramático.

---

## Otros comandos

```bash
# Revertir la última migración
npm run migration:revert

# Destruir todo (contenedor + volumen de datos)
docker compose down -v

# Acceder a psql directamente
docker exec -it db_lab_postgres psql -U labuser -d lab_db

# Dentro de psql — ver estructura e índices de una tabla
\d+ order_items

# Ver índices existentes sobre product_id
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename IN ('stocks','order_items','reviews','favorites');
```

---

## Guía de laboratorio

El ciclo de trabajo para cada fase:

```
1. Implementas el cambio (índice, reescritura, tabla de resumen…)
2. npm run db:stats -- --reset         # aisla los contadores de esta fase
3. npm run db:explain -- --name=faseX-cold  (con cache fría primero)
4. npm run benchmark  -- --label=faseX-cold --requests=50
5. npm run db:cache-clear -- --mode=warm
6. npm run benchmark  -- --label=faseX-warm --requests=50
7. npm run db:stats                    # ve el resumen acumulado
8. Comparas todos los archivos en benchmarks/ con los de la fase anterior
```

---

### Fase 0 — Baseline *(ya ejecutada)*

Estado inicial: 5 subqueries correlacionadas, ningún índice en las FK.

**Resultados de referencia (`SCALE=0.02`, producto popular):**
- Plan: 5 Seq Scans independientes; `order_items` lee 1 M filas para encontrar ~3 K
- `reviews` se escanea **dos veces** (una por `AVG`, otra por `COUNT`)
- Buffers leídos: 12 358 páginas · Execution Time: 76 ms
- Benchmark: p50 ≈ **88 ms**, p99 ≈ **170 ms**

Archivo de referencia: `benchmarks/baseline.json`

---

### Fase 1 — Índices sobre las FK

**Objetivo:** Eliminar los Seq Scans haciendo que el planner localice directamente las filas de cada tabla secundaria que pertenecen a un `product_id`.

**Qué implementar:** índices en las columnas `product_id` de las 4 tablas secundarias.

**Qué observar en el plan:**
- ¿`Seq Scan` es reemplazado por otro tipo de nodo?
- ¿Qué pasa con `Rows Removed by Filter` y con `shared_blks_read`?
- ¿Cuántos buffers se leen ahora vs. los del baseline?

**Qué medir:**
```bash
npm run db:stats -- --reset
npm run db:explain -- --name=fase1-indexes
npm run benchmark  -- --label=fase1 --requests=50
npm run benchmark  -- --label=fase1-c10 --concurrent=10 --requests=100
npm run db:stats
```

---

### Fase 2 — Reescritura de la query

**Objetivo:** Eliminar los 5 subplans correlacionados para que la BD haga una sola pasada por cada tabla. Bonus: `reviews` se lee una sola vez en lugar de dos.

**Qué implementar:** reescribe la query en [src/products/products.service.ts](src/products/products.service.ts) usando una estructura que agregue todos los valores en una pasada.

**Qué observar en el plan:**
- ¿Desaparecen los `SubPlan`?
- ¿Cuántos nodos de agregación hay ahora?
- ¿`reviews` aparece una o dos veces?

**Qué medir:**
```bash
npm run db:stats -- --reset
npm run db:explain -- --name=fase2-rewrite
npm run benchmark  -- --label=fase2 --requests=50
npm run benchmark  -- --label=fase2-c10 --concurrent=10 --requests=100
npm run db:stats
```

---

### Fase 3 — Pre-cálculo de agregados *(implementada)*

**Objetivo:** Llevar la latencia a O(1) — el endpoint sirve datos pre-calculados sin ninguna agregación en tiempo real.

**Qué se implementó:**
- Migración `1700000000002-CreateProductSummary.ts` que crea la tabla `product_summary` (vacía)
- Script `db:backfill-summary` que la rellena por lotes de 10 000 productos usando los índices de Fase 1 para hacer range scans en lugar de full table scans (50 iteraciones para `SCALE=0.50`)
- El endpoint ahora ejecuta un join PK→PK de dos tablas en lugar de agregar 45 M filas

**Query actual (`products.service.ts`):**
```sql
SELECT p.id, p.name, p.price,
  COALESCE(ps.stock,           0) AS stock,
  COALESCE(ps.total_sales,     0) AS total_sales,
  ps.average_rating                AS average_rating,
  COALESCE(ps.total_reviews,   0) AS total_reviews,
  COALESCE(ps.total_favorites, 0) AS total_favorites
FROM products p
LEFT JOIN product_summary ps ON ps.product_id = p.id
WHERE p.id = $1
```

**Setup de Fase 3:**
```bash
npm run migration:run          # crea product_summary (vacía)
npm run db:backfill-summary    # rellena 500 K filas en 50 lotes (~1–3 min)
```

**Qué observar en el plan:**
- Solo 2 nodos Index Scan (uno en `products` PK, otro en `product_summary` PK)
- `shared_blks_read` cae a ~2–4 vs ~44 de Fase 2
- Con cache fría: sigue siendo < 5 ms porque el plan casi no accede a disco

**Trade-off a reflexionar:**
- La tabla es un snapshot: escrituras en `stocks`, `order_items`, `reviews` o `favorites` no actualizan `product_summary` automáticamente
- Correcto para cargas read-heavy donde la ligera desactualización es aceptable

**Qué medir:**
```bash
npm run db:stats -- --reset
npm run db:explain -- --phase=3 --name=fase3-summary
npm run benchmark  -- --label=fase3 --requests=50
npm run benchmark  -- --label=fase3-c10 --concurrent=10 --requests=100
npm run db:stats
```

---

## Estructura del proyecto

```
db-performance-toolkit/
├── benchmarks/              ← resultados de EXPLAIN y benchmark guardados aquí
│   ├── baseline.json        ← plan de ejecución (pegable en pev2)
│   └── baseline.md          ← stats del benchmark
├── docker-compose.yml
├── .env                     ← variables locales (DB_*, SCALE, APP_PORT)
├── data-source.ts           ← DataSource para TypeORM CLI
├── src/
│   ├── config/
│   │   └── database.config.ts
│   ├── database/
│   │   ├── database.module.ts
│   │   └── migrations/
│   │       ├── 1700000000000-CreateSchema.ts        ← schema sin índices FK
│   │       ├── 1700000000001-AddProductIdIndexes.ts ← Fase 1: 4 índices en product_id
│   │       └── 1700000000002-CreateProductSummary.ts ← Fase 3: tabla product_summary
│   ├── products/
│   │   ├── products.controller.ts
│   │   ├── products.module.ts
│   │   └── products.service.ts  ← query activa (Fase 3: join con product_summary)
│   ├── scripts/
│   │   ├── seed.ts              ← genera datos con generate_series + distribución sesgada
│   │   ├── backfill-summary.ts  ← rellena product_summary por lotes de 10 000
│   │   ├── explain.ts           ← EXPLAIN ANALYZE FORMAT JSON → benchmarks/<name>.json (soporta --phase=3)
│   │   ├── benchmark.ts         ← p50/p95/p99 vía HTTP, secuencial o concurrente → benchmarks/<label>.md
│   │   ├── stats.ts             ← consulta pg_stat_statements
│   │   └── cache-clear.ts       ← cold cache (docker restart) / warm cache (pg_prewarm)
│   ├── app.module.ts
│   └── main.ts
└── package.json
```

---

## Variables de entorno

| Variable | Default | Descripción |
|---|---|---|
| `DB_HOST` | `localhost` | Host de PostgreSQL |
| `DB_PORT` | `5432` | Puerto de PostgreSQL |
| `DB_USER` | `labuser` | Usuario de la BD |
| `DB_PASSWORD` | `labpassword` | Contraseña |
| `DB_NAME` | `lab_db` | Nombre de la BD |
| `SCALE` | `0.50` | Factor de escala del seed (ver tabla arriba) |
| `APP_PORT` | `3000` | Puerto de la app NestJS |
