import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateProductSummary1700000000002 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE product_summary (
        product_id      bigint PRIMARY KEY REFERENCES products(id),
        stock           bigint  NOT NULL DEFAULT 0,
        total_sales     bigint  NOT NULL DEFAULT 0,
        average_rating  numeric(4,2),
        total_reviews   bigint  NOT NULL DEFAULT 0,
        total_favorites bigint  NOT NULL DEFAULT 0
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS product_summary`);
  }
}
