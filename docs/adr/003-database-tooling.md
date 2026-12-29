# 003 · Prisma with the PostgreSQL driver adapter

Accepted. The cloud build could fetch npm packages but the native Prisma schema engine checksum endpoint returned 403. The project uses Prisma 7, PrismaPg and generated client code. Client generation uses the JavaScript generator and sets PRISMA_SCHEMA_ENGINE_BINARY to /bin/false so an accidental attempt to invoke a native schema engine fails closed. No checksum or TLS verification is disabled.

The initial DDL was generated from schema.prisma with Prisma's schema-engine-wasm. Commit reviewed SQL under a new sorted directory. The pg runner takes a transaction-scoped advisory lock, validates SHA-256 digests against qf_migrations and applies all missing migrations atomically. Use pnpm db:migrate for deployments. Prisma Migrate's history table is independent. Avoid mixing runners. The demo receipt table intentionally lives outside the Prisma models.
