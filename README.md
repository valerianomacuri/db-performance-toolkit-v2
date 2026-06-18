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

# 4. Genera datos (~1.82 M filas con SCALE=0.02, tarda 30–90 s)
npm run db:seed

# 5. Levanta la app NestJS (terminal separada)
npm run start:dev

# 6. Verifica el endpoint
curl localhost:3000/products/1/detail
```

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

Respuesta ejemplo:
```json
{
  "id": "1", "name": "product-1-43b8acf0", "price": "551.10",
  "stock": "7283", "total_sales": "3440",
  "average_rating": "2.97", "total_reviews": "118", "total_favorites": "99"
}
```

---

## Comandos de medición

| Comando | Qué hace |
|---|---|
| `npm run db:explain -- --name=<etiqueta>` | Corre `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)` sobre la query del endpoint y guarda el resultado en `benchmarks/<etiqueta>.txt` |
| `npm run benchmark -- --label=<etiqueta>` | 30 requests HTTP secuenciales (mix 50% popular / 50% random), reporta min / mean / p50 / p95 / p99 |
| `npm run benchmark -- --label=<etiqueta> --requests=100` | Igual pero con N requests configurable |

Los resultados se acumulan en `benchmarks/` — no se sobreescriben archivos anteriores si usas etiquetas distintas.

---

## Escalar los datos

El seed usa la variable de entorno `SCALE` para ajustar el volumen. Valores de referencia:

| `SCALE` | products | stocks | order_items | reviews | favorites | **Total** | Seed (aprox.) | Disco (aprox.) |
|---|---|---|---|---|---|---|---|---|
| `0.02` (default) | 20 K | 200 K | 1 M | 200 K | 400 K | **1.82 M** | 30–90 s | ~200 MB |
| `0.05` | 50 K | 500 K | 2.5 M | 500 K | 1 M | **4.55 M** | 2–4 min | ~500 MB |
| `0.10` | 100 K | 1 M | 5 M | 1 M | 2 M | **9.1 M** | 4–8 min | ~1 GB |
| `0.25` | 250 K | 2.5 M | 12.5 M | 2.5 M | 5 M | **22.75 M** | 10–20 min | ~2.5 GB |
| `0.50` | 500 K | 5 M | 25 M | 5 M | 10 M | **45.5 M** | 20–40 min | ~5 GB |
| `1.00` | 1 M | 10 M | 50 M | 10 M | 20 M | **91 M** | 45–90 min | ~10 GB |

### Cómo cambiar la escala

El seed es **idempotente**: trunca y regenera todo en cada ejecución.

```bash
# Linux / Mac
SCALE=0.10 npm run db:seed

# Windows PowerShell
$env:SCALE="0.10"; npm run db:seed

# Windows CMD
set SCALE=0.10 && npm run db:seed
```

> **Nota sobre el planner a distintas escalas:** A `SCALE=0.02` la tabla `order_items` cabe fácilmente en el buffer cache de PostgreSQL, lo que puede hacer que los Seq Scans parezcan "baratos" en tiempo real aunque el plan muestre muchas filas removidas. A partir de `SCALE=0.10` los datos exceden los buffers disponibles y el impacto en latencia se vuelve más pronunciado — es el punto más interesante para validar tus optimizaciones.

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

# Ver índices existentes
SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'order_items';
```

---

## Guía de laboratorio

El ciclo de trabajo para cada fase es siempre el mismo:

```
1. Implementas el cambio (índice, reescritura, tabla de resumen…)
2. npm run db:explain -- --name=faseX-<etiqueta>
3. npm run benchmark  -- --label=faseX-<etiqueta>
4. Comparas el plan y las métricas con los de la fase anterior
```

---

### Fase 0 — Baseline *(ya ejecutada)*

Estado inicial: 5 subqueries correlacionadas, ningún índice en las FK.

**Resultados de referencia (`SCALE=0.02`, producto popular):**
- Plan: 5 Seq Scans independientes; `order_items` lee 1 M filas para encontrar ~3 K (51% del tiempo total)
- `reviews` se escanea **dos veces** (una por `AVG`, otra por `COUNT`)
- Buffers leídos: 12 358 páginas
- Benchmark: p50 ≈ **88 ms**, p99 ≈ **170 ms**

Archivo de referencia: `benchmarks/baseline.txt`

---

### Fase 1 — Índices sobre las FK

**Objetivo:** Eliminar los Seq Scans haciendo que el planner pueda localizar directamente las filas de cada tabla secundaria que pertenecen a un `product_id`.

**Qué implementar:** índices en las columnas `product_id` de las 4 tablas secundarias.

**Qué observar en el plan:**
- ¿`Seq Scan` es reemplazado por otro tipo de nodo?
- ¿Qué pasa con `Rows Removed by Filter`?
- ¿Cuántos buffers se leen ahora vs. los 12 358 del baseline?

**Qué medir:**
```bash
npm run db:explain -- --name=fase1-indexes
npm run benchmark  -- --label=fase1-indexes
```

---

### Fase 2 — Reescritura de la query

**Objetivo:** Eliminar los 5 subplans correlacionados para que la BD haga una sola pasada por cada tabla en lugar de una por subplan. Bonus: `reviews` se lee una sola vez en lugar de dos.

**Qué implementar:** reescribe la query en `src/products/products.service.ts` usando una estructura que agregue todos los valores en una pasada.

**Qué observar en el plan:**
- ¿Desaparecen los `SubPlan`?
- ¿Cuántos nodos de agregación hay ahora?
- ¿`reviews` aparece una o dos veces?

**Qué medir:**
```bash
npm run db:explain -- --name=fase2-rewrite
npm run benchmark  -- --label=fase2-rewrite
```

---

### Fase 3 — Pre-cálculo de agregados

**Objetivo:** Llevar la latencia a O(1) — el endpoint sirve datos ya calculados sin ninguna agregación en tiempo real.

**Qué implementar:** una tabla de resumen con los agregados pre-calculados y un mecanismo para mantenerla actualizada. El endpoint lee de esa tabla directamente.

**Qué observar en el plan:**
- ¿Cuántos nodos hay en el plan?
- ¿Cuántos buffers se leen?

**Qué reflexionar:**
- ¿Cuánto puede desactualizarse la información? ¿Es aceptable para tu caso de uso?
- ¿Qué pasa con las escrituras? ¿Cuánto trabajo extra añades por cada `INSERT`/`UPDATE`?

**Qué medir:**
```bash
npm run db:explain -- --name=fase3-precomputed
npm run benchmark  -- --label=fase3-precomputed
```

---

## Estructura del proyecto

```
db-performance-toolkit/
├── benchmarks/              ← resultados de EXPLAIN guardados aquí
│   └── baseline.txt
├── docker-compose.yml
├── .env                     ← variables locales (DB_*, SCALE, APP_PORT)
├── data-source.ts           ← DataSource para TypeORM CLI
├── src/
│   ├── config/
│   │   └── database.config.ts
│   ├── database/
│   │   ├── database.module.ts
│   │   └── migrations/
│   │       └── 1700000000000-CreateSchema.ts   ← schema sin índices FK
│   ├── products/
│   │   ├── products.controller.ts
│   │   ├── products.module.ts
│   │   └── products.service.ts  ← aquí vive la query baseline
│   ├── scripts/
│   │   ├── seed.ts          ← genera datos con generate_series + distribución sesgada
│   │   ├── explain.ts       ← EXPLAIN ANALYZE BUFFERS → benchmarks/<name>.txt
│   │   └── benchmark.ts     ← p50/p95/p99 via HTTP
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
| `SCALE` | `0.02` | Factor de escala del seed (ver tabla arriba) |
| `APP_PORT` | `3000` | Puerto de la app NestJS |
