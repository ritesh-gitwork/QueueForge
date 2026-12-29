import { writeFileSync } from "node:fs";
import { spec } from "../dist/apps/api/app.js";
import { redis } from "../dist/packages/redis/index.js";
const item = [];
for (const [path, ops] of Object.entries(spec.paths)) {
  for (const [verb, op] of Object.entries(ops)) {
    const method = verb.toUpperCase();
    const request = {
      method,
      url: "{{baseUrl}}" + path.replace("{id}", "{{id}}"),
      header: [{ key: "Content-Type", value: "application/json" }],
    };
    if (op.parameters.some((p) => p.name === "X-Project-Id"))
      request.header.push(
        { key: "X-Project-Id", value: "{{projectId}}" },
        { key: "Authorization", value: "Bearer {{apiKey}}" },
      );
    if (op.requestBody)
      request.body = {
        mode: "raw",
        raw: JSON.stringify(
          op.requestBody.content["application/json"].example,
          null,
          2,
        ),
      };
    item.push({ name: method + " " + path, request });
  }
}
writeFileSync(
  "docs/QueueForge.postman_collection.json",
  JSON.stringify(
    {
      info: {
        name: "QueueForge",
        schema:
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      variable: ["baseUrl", "id", "projectId", "apiKey"].map((key) => ({
        key,
        value: key === "baseUrl" ? "http://localhost:8090/api/v1" : "",
      })),
      item,
    },
    null,
    2,
  ),
);
redis.disconnect();
