import { loadEnvConfig } from "@next/env";
import { config } from "dotenv";
import { defineConfig, env } from "prisma/config";

if (process.env.NODE_ENV === "production") {
  loadEnvConfig(process.cwd());
} else {
  config({ quiet: true });
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  engine: "classic",
  datasource: {
    url: env("DATABASE_URL"),
  },
});
