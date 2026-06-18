import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

// Fase 3: product_summary pre-computed → single PK join, O(1) reads, ~2-4 buffer hits
const DETAIL_QUERY = `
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
