import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { gzip } from "node:zlib";
import { createGzip } from "node:zlib";
import { promisify } from "node:util";
import { spawnSync } from "node:child_process";
import apiApp from "./artifacts/api-server/src/app";
import { runMigrations } from "./artifacts/api-server/src/index";
import { ensureInMemoryBaseSchema, seedInMemoryDefaults } from "./artifacts/api-server/src/bootstrap";
import { startBancaStatusJob } from "./artifacts/api-server/src/banca-status-job";
import { logger } from "./artifacts/api-server/src/lib/logger";

const gzipAsync = promisify(gzip);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const distDir = path.resolve(__dirname, "artifacts/praticosys/dist/public");
const GZIP_MIN_BYTES = 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/**
 * Gera o build de produção se ele ainda não existir no container.
 * Sem isso o app cairia no Vite dev server (extremamente mais lento).
 */
function newestSourceMtime(dir: string, acc = { t: 0 }): number {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc.t;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      newestSourceMtime(full, acc);
    } else if (/\.(tsx?|jsx?|css|html)$/.test(entry.name)) {
      try {
        acc.t = Math.max(acc.t, fs.statSync(full).mtimeMs);
      } catch {}
    }
  }
  return acc.t;
}

function ensureBuild(): boolean {
  const indexFile = path.join(distDir, "index.html");
  if (fs.existsSync(indexFile)) {
    // Build existe: só reutiliza se for mais recente que qualquer fonte.
    const builtAt = fs.statSync(indexFile).mtimeMs;
    const srcAt = newestSourceMtime(path.resolve(__dirname, "artifacts/praticosys/src"));
    const htmlAt = fs.statSync(path.resolve(__dirname, "artifacts/praticosys/index.html")).mtimeMs;
    if (builtAt > Math.max(srcAt, htmlAt)) return true;
    logger.info("Frontend sources changed since last build — rebuilding...");
  }
  if (process.env.SKIP_BUILD_ON_START === "true") return fs.existsSync(indexFile);

  logger.info("No production build found — building frontend (this runs once per deploy)...");
  const result = spawnSync("npx", ["vite", "build", "--config", "artifacts/praticosys/vite.config.ts"], {
    cwd: __dirname,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
    timeout: 300_000,
  });
  if (result.status !== 0) {
    logger.error({ status: result.status, signal: result.signal }, "Frontend build failed");
    return false;
  }
  return fs.existsSync(indexFile);
}

/**
 * Compressão gzip para respostas JSON da API.
 * Usa o zlib nativo e só comprime payloads relevantes.
 */
function apiCompression(req: Request, res: Response, next: NextFunction) {
  const acceptEncoding = String(req.headers["accept-encoding"] ?? "");
  if (!acceptEncoding.includes("gzip")) return next();

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.getHeader("Content-Encoding")) return originalJson(body as any);

    let raw: string;
    try {
      raw = JSON.stringify(body);
    } catch {
      return originalJson(body as any);
    }
    const buffer = Buffer.from(raw, "utf8");
    if (buffer.length < GZIP_MIN_BYTES) return originalJson(body as any);

    gzipAsync(buffer, (err, zipped) => {
      if (err) {
        originalJson(body as any);
        return;
      }
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Length", String(zipped.length));
      res.end(zipped);
    });
    return res;
  }) as typeof res.json;

  return next();
}

/**
 * Serve os assets do build já comprimidos em streaming (sem cache em memória,
 * para não consumir a RAM do container). Imagens e fontes seguem para o
 * express.static, que as entrega sem compressão.
 */
function staticAssets(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();

  let urlPath: string;
  try {
    urlPath = decodeURIComponent(req.path);
  } catch {
    return next();
  }
  if (urlPath.includes("\0")) return next();

  const filePath = path.resolve(distDir, "." + urlPath);
  if (!filePath.startsWith(distDir + path.sep)) return next();

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return next();

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    const isHashedAsset = /[\\/]assets[\\/]/.test(filePath);
    const cacheControl = isHashedAsset ? "public, max-age=31536000, immutable" : "public, max-age=3600";
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

    const compressible = Boolean(mime) && stat.size >= GZIP_MIN_BYTES;
    const acceptsGzip = String(req.headers["accept-encoding"] ?? "").includes("gzip");
    if (!compressible || !acceptsGzip) return next();

    res.setHeader("Content-Type", mime!);
    res.setHeader("Cache-Control", cacheControl);
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }

    res.setHeader("Content-Encoding", "gzip");
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => res.end());
    const gz = createGzip();
    gz.on("error", () => res.end());
    stream.pipe(gz).pipe(res);
  });
}

async function startServer() {
  await ensureInMemoryBaseSchema();
  await runMigrations();
  await seedInMemoryDefaults();
  startBancaStatusJob();

  const hasBuild = ensureBuild();

  const serverApp = express();
  serverApp.disable("x-powered-by");
  serverApp.set("trust proxy", ["loopback", "linklocal", "uniquelocal"]);
  serverApp.use(apiCompression);
  serverApp.use(apiApp);

  if (hasBuild) {
    serverApp.use(staticAssets);
    serverApp.use(
      express.static(distDir, {
        index: false,
        etag: true,
        setHeaders(res, filePath) {
          if (/[\\/]assets[\\/]/.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else {
            res.setHeader("Cache-Control", "public, max-age=3600");
          }
        },
      }),
    );
    serverApp.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
    logger.info({ distDir }, "Serving built frontend (static + gzip)");
  } else {
    logger.warn(
      { distDir },
      "No production build available — falling back to the Vite dev server (slow).",
    );
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, "artifacts/praticosys/vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: "spa",
    });
    serverApp.use(vite.middlewares);
  }

  const server = serverApp.listen(PORT, "0.0.0.0", () => {
    logger.info(
      { port: PORT, mode: hasBuild ? "production-build" : "dev-server" },
      "PráticoSys server listening",
    );
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
}

startServer().catch((err) => {
  logger.error({ err }, "Failed to start PráticoSys server");
  process.exit(1);
});
