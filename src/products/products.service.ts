import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

// Fase 2: CTEs pre-agregan cada tabla en una fila → elimina los 5 SubPlans y lee reviews una sola vez
const DETAIL_QUERY = `
  WITH
    s_agg  AS (SELECT product_id, SUM(quantity) AS stock
               FROM stocks WHERE product_id = $1 GROUP BY product_id),
    oi_agg AS (SELECT product_id, COUNT(*) AS total_sales
               FROM order_items WHERE product_id = $1 GROUP BY product_id),
    r_agg  AS (SELECT product_id, AVG(rating) AS average_rating, COUNT(*) AS total_reviews
               FROM reviews WHERE product_id = $1 GROUP BY product_id),
    f_agg  AS (SELECT product_id, COUNT(*) AS total_favorites
               FROM favorites WHERE product_id = $1 GROUP BY product_id)
  SELECT
    p.id,
    p.name,
    p.price,
    COALESCE(s_agg.stock,           0) AS stock,
    COALESCE(oi_agg.total_sales,    0) AS total_sales,
    r_agg.average_rating               AS average_rating,
    COALESCE(r_agg.total_reviews,   0) AS total_reviews,
    COALESCE(f_agg.total_favorites, 0) AS total_favorites
  FROM products p
  LEFT JOIN s_agg  ON s_agg.product_id  = p.id
  LEFT JOIN oi_agg ON oi_agg.product_id = p.id
  LEFT JOIN r_agg  ON r_agg.product_id  = p.id
  LEFT JOIN f_agg  ON f_agg.product_id  = p.id
  WHERE p.id = $1
`;

@Injectable()
export class ProductsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getProductDetail(id: number) {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const rows = await runner.query(DETAIL_QUERY, [id]);
      return rows[0] ?? null;
    } finally {
      await runner.release();
    }
  }
}
