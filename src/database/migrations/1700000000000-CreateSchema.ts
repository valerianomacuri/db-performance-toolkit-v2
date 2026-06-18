import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateSchema1700000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE products (
        id    bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        name  varchar(255),
        price decimal(10, 2)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE stocks (
        id         bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        product_id bigint REFERENCES products(id),
        quantity   int
      )
    `);

    await queryRunner.query(`
      CREATE TABLE order_items (
        id         bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        product_id bigint REFERENCES products(id),
        quantity   int
      )
    `);

    await queryRunner.query(`
      CREATE TABLE reviews (
        id         bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        product_id bigint REFERENCES products(id),
        rating     int
      )
    `);

    await queryRunner.query(`
      CREATE TABLE favorites (
        id         bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
        product_id bigint REFERENCES products(id)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS favorites`);
    await queryRunner.query(`DROP TABLE IF EXISTS reviews`);
    await queryRunner.query(`DROP TABLE IF EXISTS order_items`);
    await queryRunner.query(`DROP TABLE IF EXISTS stocks`);
    await queryRunner.query(`DROP TABLE IF EXISTS products`);
  }
}
