// Helpers shared by the local server (server.js) and the Vercel functions (api/*.js).
// They only rely on Node's IncomingMessage / ServerResponse so both runtimes work.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function getQuery(req) {
  return new URL(req.url ?? "/", "http://localhost").searchParams;
}

export async function readJson(req, limit = 16 * 1024) {
  // Vercel parses the body lazily into req.body; the local server leaves the stream untouched.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    return parseJson(String(req.body));
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "El cuerpo de la petición es demasiado grande.");
    chunks.push(chunk);
  }
  return parseJson(Buffer.concat(chunks).toString("utf8"));
}

function parseJson(text) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "El cuerpo de la petición no es JSON válido.");
  }
}

// Wraps a handler so thrown HttpErrors become JSON responses and anything else a 500.
export function route(methods) {
  return async (req, res) => {
    const handler = methods[req.method];
    if (!handler) {
      res.setHeader("Allow", Object.keys(methods).join(", "));
      return sendJson(res, 405, { error: "Método no permitido." });
    }
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      return sendJson(res, 500, { error: "Error interno del servidor." });
    }
  };
}
