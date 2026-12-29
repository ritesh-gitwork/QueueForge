import pino from "pino";
export const logger = pino({
  redact: [
    "password",
    "authorization",
    "cookie",
    "payload",
    "*.password",
    "*.token",
  ],
});
export const redact = (s: string) =>
  s
    .replace(
      /(bearer\s+|(?:password|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}]+|qf_[a-zA-Z0-9_-]+|(?:postgres(?:ql)?|rediss?):\/\/\S+/gi,
      "[redacted]",
    )
    .slice(0, 4096);
export function loop(task: () => Promise<unknown>, ms: number) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await task();
    } catch (e) {
      logger.error(redact(String(e)));
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, ms);
}
