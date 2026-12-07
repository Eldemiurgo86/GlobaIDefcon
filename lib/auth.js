import { timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";

// Every action that spends Claude credits or changes what the broadcast shows
// requires the ADMIN_TOKEN, sent as "Authorization: Bearer <token>".
export function isAdmin(req) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return false;
  const match = /^Bearer (.+)$/.exec(req.headers?.authorization ?? "");
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function requireAdmin(req) {
  if (!process.env.ADMIN_TOKEN) {
    throw new HttpError(503, "El servidor no tiene ADMIN_TOKEN configurado; las acciones de administrador están desactivadas.");
  }
  if (!isAdmin(req)) throw new HttpError(401, "Clave de administrador incorrecta.");
}
