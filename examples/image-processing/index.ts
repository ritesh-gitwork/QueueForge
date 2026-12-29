import { run } from "../client.js";
import { writeFile } from "node:fs/promises";
const image = (await run("images", "resize-image", { size: 192 })) as {
  png: string;
};
await writeFile("queueforge.png", Buffer.from(image.png, "base64"), {
  flag: "wx",
});
