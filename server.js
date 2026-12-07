// Local server: serves the panel and the same /api handlers that Vercel runs.
// Usage: npm start, then open http://localhost:3000 (or add it to OBS as a browser source).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
if (existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));

const { SECURITY_HEADERS } = await import("./lib/security.js");
const { sendJson } = await import("./lib/http.js");

const API = {
  admin: (await import("./api/admin.js")).default,
  analyst: (await import("./api/analyst.js")).default,
  history: (await import("./api/history.js")).default,
  intel: (await import("./api/intel.js")).default,
  sensors: (await import("./api/sensors.js")).default,
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// Only index.html and assets/ are public; .env, data/ and lib/ never are.
const assetsDir = path.join(root, "assets");

async function serveStatic(pathname, res) {
  const file =
    pathname === "/" || pathname === "/index.html"
      ? path.join(root, "index.html")
      : path.join(root, path.normalize(decodeURIComponent(pathname)));
  const allowed = file === path.join(root, "index.html") || file.startsWith(assetsDir + path.sep);
  const info = allowed ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) {
    res.statusCode = 404;
    return res.end("No encontrado");
  }
  res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
  res.end(await readFile(file));
}

const server = createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  const { pathname } = new URL(req.url, "http://localhost");
  const api = /^\/api\/([a-z]+)$/.exec(pathname);
  if (api) {
    const handler = API[api[1]];
    return handler ? handler(req, res) : sendJson(res, 404, { error: "Ruta desconocida." });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    return res.end();
  }
  try {
    await serveStatic(pathname, res);
  } catch {
    res.statusCode = 400;
    res.end();
  }
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
server.listen(port, host, () => {
  console.log(`Monitor en http://${host}:${port}`);
  if (!process.env.ANTHROPIC_API_KEY) console.warn("Aviso: falta ANTHROPIC_API_KEY; el parte de situación no se generará.");
  if (!process.env.ADMIN_TOKEN) console.warn("Aviso: falta ADMIN_TOKEN; el panel de administrador estará bloqueado.");
});
