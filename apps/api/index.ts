import app, { scrape } from "./app.js";
import { env } from "../../packages/config/index.js";
import { logger } from "../../packages/logger/index.js";
app.listen(env.PORT, () => logger.info({ port: env.PORT }, "API listening"));
if (process.env.INTERNAL_METRICS === "true") scrape.listen(9091);
