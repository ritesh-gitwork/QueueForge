import { Server } from "socket.io";
import { env } from "../../packages/config/index.js";
import { redis } from "../../packages/redis/index.js";
import { authenticate } from "../api/auth.js";
import { loop } from "../../packages/logger/index.js";
const io = new Server(env.REALTIME_PORT, {
  cors: { origin: env.ORIGIN, credentials: true },
  allowRequest: (req, done) =>
    done(null, !req.headers.origin || req.headers.origin === env.ORIGIN),
});
io.use(async (socket, next) => {
  const session = socket.handshake.headers.cookie
    ?.split(/; */)
    .find((v) => v.startsWith("session="))
    ?.slice(8);
  const { apiKey, projectId } = socket.handshake.auth;
  socket.data.authorize = () => authenticate(session, apiKey, projectId);
  try {
    socket.data.projectId = (await socket.data.authorize()).projectId;
    next();
  } catch {
    next(Error("Unauthorized"));
  }
});
io.on("connection", (socket) => {
  socket.join(socket.data.projectId);
  const check = loop(async () => {
    try {
      await socket.data.authorize();
    } catch {
      socket.disconnect(true);
    }
  }, 10000);
  socket.on("disconnect", () => clearInterval(check));
});
const sub = redis.duplicate();
sub.on("message", (_, message) => {
  const { projectId, type, id } = JSON.parse(message);
  io.to(projectId).emit(type, { id });
  io.to(projectId).emit("change", { type, id });
});
await sub.subscribe("qf:events");
