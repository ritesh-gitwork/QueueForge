import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../config/index.js";
export const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 3000,
    max: 16,
  }),
  transactionOptions: { timeout: 15000, maxWait: 5000 },
});
export type Tx = Prisma.TransactionClient;
export async function now(t: Tx) {
  const [row] = await t.$queryRaw<
    { time: Date }[]
  >`SELECT clock_timestamp() AS time`;
  return row.time;
}
