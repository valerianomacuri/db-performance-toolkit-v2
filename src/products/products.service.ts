import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

const DETAIL_QUERY = `
  SELECT
    p.id,
    p.name,
    p.price,
    (SELECT SUM(s.quantity)  FROM stocks s     WHERE s.product_id = p.id) AS stock,
    (SELECT COUNT(*)         FROM order_items oi WHERE oi.product_id = p.id) AS total_sales,
    (SELECT AVG(r.rating)   FROM reviews r    WHERE r.product_id = p.id) AS average_rating,
    (SELECT COUNT(*)         FROM reviews r    WHERE r.product_id = p.id) AS total_reviews,
    (SELECT COUNT(*)         FROM favorites f  WHERE f.product_id = p.id) AS total_favorites
  FROM products p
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
