import { run } from "../client.js";
import { writeFile } from "node:fs/promises";
const report = (await run("reports", "generate-report", {})) as { csv: string };
await writeFile("queueforge.csv", report.csv, { flag: "wx" });
