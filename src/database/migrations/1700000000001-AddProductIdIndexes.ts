import { MigrationInterface, QueryRunner } from "typeorm";

export class AddProductIdIndexes1700000000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX idx_stocks_product_id      ON stocks(product_id)`);
    await queryRunner.query(`CREATE INDEX idx_order_items_product_id ON order_items(product_id)`);
    await queryRunner.query(`CREATE INDEX idx_reviews_product_id     ON reviews(product_id)`);
    await queryRunner.query(`CREATE INDEX idx_favorites_product_id   ON favorites(product_id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX idx_favorites_product_id`);
    await queryRunner.query(`DROP INDEX idx_reviews_product_id`);
    await queryRunner.query(`DROP INDEX idx_order_items_product_id`);
    await queryRunner.query(`DROP INDEX idx_stocks_product_id`);
  }
}
