import { MODEL, FALLBACK_PARAMS, getClient, assertNotRefused, textOf, toHttpError } from "./claude.js";
import { currentReport } from "./intel.js";
import { HttpError } from "./http.js";

const MAX_QUERY = 600;

const MODES = {
  ask: {
    effort: "medium",
    system: "Eres el analista del monitor. Responde de forma técnica y breve, en español, usando el parte de situación como contexto. Si el parte no cubre la pregunta, dilo.",
    prompt: (query) => `Pregunta del administrador: ${query}`,
  },
  summary: {
    effort: "low",
    system: "Eres el analista del monitor. Escribe en español.",
    prompt: () => "Redacta un resumen ejecutivo del parte en 5-7 viñetas, de lo más grave a lo menos grave.",
  },
  forecast: {
    effort: "high",
    system: "Eres un estratega geopolítico. Escribe en español. Separa lo probable de lo posible y evita el alarmismo.",
    prompt: () => "Proyecta los escenarios más probables para las próximas 2-4 semanas a partir del parte, con los indicadores que confirmarían cada uno.",
  },
  translate: {
    effort: "low",
    system: "You are a professional translator for a geopolitical briefing.",
    prompt: () => "Translate the briefing into English, keeping its sober, technical tone. Output only the translation.",
  },
};

export async function runAnalyst(mode, query = "") {
  const config = MODES[mode];
  if (!config) throw new HttpError(400, "Modo de análisis desconocido.");
  if (mode === "ask") {
    query = String(query ?? "").trim();
    if (!query) throw new HttpError(400, "Escribe una pregunta.");
    if (query.length > MAX_QUERY) throw new HttpError(400, `La pregunta no puede pasar de ${MAX_QUERY} caracteres.`);
  }
  const report = currentReport();
  if (!report) throw new HttpError(409, "Todavía no hay un parte de situación. Pulsa “Actualizar parte” primero.");

  try {
    const response = await getClient().beta.messages.create({
      ...FALLBACK_PARAMS,
      model: MODEL,
      max_tokens: 16000,
      system: config.system,
      output_config: { effort: config.effort },
      messages: [
        {
          role: "user",
          content: `Parte de situación (${report.generatedAt}):\n\n${report.reportText}\n\n${config.prompt(query)}`,
        },
      ],
    });
    assertNotRefused(response);
    return { mode, text: textOf(response) };
  } catch (err) {
    throw toHttpError(err);
  }
}
