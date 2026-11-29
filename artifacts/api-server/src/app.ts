import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { sessionAuth } from "./middleware/session";

const app: Express = express();

app.set("trust proxy", ["loopback", "linklocal", "uniquelocal"]);

const configuredOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(
  cors({
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    origin(origin, callback) {
      if (!origin) return callback(null, false);
      if (configuredOrigins.includes(origin)) return callback(null, true);
      if (
        process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  }),
);
app.use('/api/backups', express.json({ limit: '8mb', inflate: false }));
app.use(express.json({ limit: '128kb', inflate: false }));
app.use(express.urlencoded({ extended: true }));

// Validação de sessão em todas as rotas (exceto as públicas)
app.use("/api", sessionAuth);
app.use("/api", router);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    Number.isInteger(err?.status) && err.status >= 400 && err.status < 500
      ? err.status
      : Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500
        ? err.statusCode
        : 500;
  if (status >= 500) {
    logger.error({ name: err?.name, code: err?.code }, "Unhandled Express error");
    return res.status(500).json({ error: "Erro interno do servidor." });
  }
  if (status === 413) {
    return res.status(413).json({ error: "Corpo da requisição muito grande." });
  }
  return res.status(status).json({ error: "Requisição inválida." });
});

export default app;
