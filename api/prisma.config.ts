import { defineConfig } from 'prisma/config';

// DATABASE_URL comes from the environment (never committed). `prisma generate` does not connect,
// so a placeholder lets the client be generated at install / Docker build time.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://placeholder@localhost:5432/placeholder' },
});
