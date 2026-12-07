import Anthropic from "@anthropic-ai/sdk";
import { HttpError } from "./http.js";

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

// On a policy decline the API re-runs the request on a server-chosen fallback model
// inside the same call, instead of leaving the panel empty.
export const FALLBACK_PARAMS = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

let client;

export function getClient() {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    throw new HttpError(503, "Falta ANTHROPIC_API_KEY en el servidor. Añádela al archivo .env o a las variables del proyecto.");
  }
  client = new Anthropic();
  return client;
}

// Tests inject a client whose fetch is mocked.
export function setClient(next) {
  client = next;
}

export function assertNotRefused(response) {
  if (response.stop_reason === "refusal") {
    throw new HttpError(422, "Claude rechazó la petición. Reformula la consulta.");
  }
}

export function textOf(response) {
  return response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

// Maps SDK errors to messages the admin can act on.
export function toHttpError(err) {
  if (err instanceof HttpError) return err;
  if (err instanceof Anthropic.AuthenticationError) return new HttpError(502, "La clave de Anthropic no es válida.");
  if (err instanceof Anthropic.RateLimitError) return new HttpError(429, "Límite de uso de Claude alcanzado. Prueba de nuevo en unos minutos.");
  if (err instanceof Anthropic.APIError) return new HttpError(502, `Claude devolvió un error (${err.status ?? "sin estado"}).`);
  return err;
}
