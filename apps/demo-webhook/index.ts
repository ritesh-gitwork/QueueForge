import express from "express";
import { db } from "../../packages/database/index.js";
const app = express();
app.use(express.json());
app.post("/events", async (req, res) => {
  const id = req.get("Idempotency-Key");
  if (!id || !/^[-\da-f]{36}$/.test(id)) return res.sendStatus(400);
  // Inserting the receipt IS the demo side effect. A duplicate is a successful no-op.
  await db.$executeRaw`INSERT INTO demo_receipts(id,received) VALUES(${id},now()) ON CONFLICT DO NOTHING`;
  res.sendStatus(202);
});
app.listen(4002);
