// Bundle the same compiled application for people opening the demo from disk.
import { readFileSync, writeFileSync } from "node:fs";
import { URL } from "node:url";
const read = (file) => readFileSync(new URL("./dist/" + file, import.meta.url));
const html = read("index.html")
  .toString()
  .replace(
    /<script [^>]*src="([^"]+)"[^>]*><\/script>/,
    (_, source) =>
      '<script type="module">' +
      read(source)
        .toString()
        .replace(/<\/script/gi, "<\\/script") +
      "</script>",
  )
  .replace(
    /<link rel="stylesheet" [^>]*href="([^"]+)"[^>]*>/,
    (_, source) => "<style>" + read(source) + "</style>",
  )
  .replace(
    /<link rel="icon" href="([^"]+)"[^>]*>/,
    (_, source) =>
      '<link rel="icon" href="data:image/svg+xml;base64,' +
      read(source).toString("base64") +
      '">',
  );
if (
  !html.includes('<script type="module">') ||
  !html.includes("<style>") ||
  /(?:src|href)="\.\/assets\//.test(html)
)
  throw Error("Expected a standalone Vite bundle");
writeFileSync(new URL("./dist/QueueForge.html", import.meta.url), html);
