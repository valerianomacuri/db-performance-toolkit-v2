import "reflect-metadata";
import { DataSource } from "typeorm";
import * as dotenv from "dotenv";

dotenv.config();

export default new DataSource({
  type: "postgres",
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  username: process.env.DB_USER || "labuser",
  password: process.env.DB_PASSWORD || "labpassword",
  database: process.env.DB_NAME || "lab_db",
  migrations: ["src/database/migrations/*.ts"],
  migrationsTableName: "typeorm_migrations",
});
