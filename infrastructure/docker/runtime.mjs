import process from "node:process";
// Stage only runtime dependencies, keeping pnpm's relative symlinks intact.
// Prisma CLI and TypeScript are build-time peers of the generated client.
import {
  cpSync,
  readFileSync,
  realpathSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { dirname, relative, join } from "node:path";
const target = process.argv[2];
if (!target || existsSync(target))
  throw Error("Expected a new target directory");
function copy(path) {
  const to = join(target, path);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(path, to, { recursive: true, verbatimSymlinks: true });
}
const visited = new Set();
function include(path) {
  const dir = relative(".", realpathSync(path));
  const store = dir.split("/").slice(0, 3).join("/");
  if (!store.startsWith("node_modules/.pnpm/"))
    throw Error("Unexpected dependency " + path);
  if (visited.has(store)) return;
  visited.add(store);
  copy(store);
  const pkg = JSON.parse(readFileSync(dir + "/package.json", "utf8"));
  for (const dep of Object.keys({
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  })) {
    const link = join(store, "node_modules", dep);
    if (!["prisma", "typescript"].includes(dep) && existsSync(link))
      include(link);
  }
}
for (const dep of [
  "@prisma/client",
  "@prisma/adapter-pg",
  "pg",
  "bcryptjs",
  "cookie-parser",
  "cors",
  "cron-parser",
  "dotenv",
  "express",
  "express-rate-limit",
  "helmet",
  "ioredis",
  "nodemailer",
  "pino",
  "prom-client",
  "sharp",
  "socket.io",
  "swagger-ui-express",
  "zod",
]) {
  copy("node_modules/" + dep);
  include("node_modules/" + dep);
}
for (const path of [
  "dist",
  "packages/database/migrations",
  "apps/dashboard/public",
  "package.json",
])
  copy(path);
