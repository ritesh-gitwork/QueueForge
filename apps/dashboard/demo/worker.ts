import type { Task, Event } from "./handlers";

const send = (event: Event) => self.postMessage(event);
self.onmessage = async ({ data }: MessageEvent<Task>) => {
  // The scheduler validates each handler's payload before dispatch.
  const { name, payload, attempt } = data;
  switch (name) {
    case "process-data": {
      const { values } = payload as { values: number[] };
      send({
        kind: "done",
        result: {
          min: Math.min(...values),
          max: Math.max(...values),
          count: values.length,
          mean: values.reduce((a, b) => a + b, 0) / values.length,
        },
      });
      break;
    }
    case "long-running": {
      const { ms } = payload as { ms: number };
      const start = performance.now();
      for (let i = 1; i <= 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, ms / 20));
        send({ kind: "progress", value: i * 5 });
      }
      send({
        kind: "done",
        result: { elapsedMs: Math.round(performance.now() - start) },
      });
      break;
    }
    case "simulate-failure": {
      if (attempt <= (payload as { failures: number }).failures) {
        send({
          kind: "error",
          message: "Simulated transient failure",
          permanent: false,
        });
      } else send({ kind: "done", result: { attempt } });
      break;
    }
    case "permanent-failure":
      send({
        kind: "error",
        message: "Simulated permanent error",
        permanent: true,
      });
      break;
    case "cpu-task": {
      const { iterations } = payload as { iterations: number };
      let sum = 0;
      for (let i = 0; i < iterations; i++) sum += Math.sqrt(i);
      send({ kind: "done", result: { iterations, sum } });
      break;
    }
  }
};
