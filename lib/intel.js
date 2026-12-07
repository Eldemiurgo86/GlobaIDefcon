import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MODEL, FALLBACK_PARAMS, getClient, assertNotRefused, textOf, toHttpError } from "./claude.js";
import { loadJson, saveJson } from "./store.js";
import { HttpError } from "./http.js";
import { recordReport } from "./history.js";
import { getSensors } from "./sensors.js";

const TTL_MS = Number(process.env.INTEL_TTL_MINUTES || 60) * 60 * 1000;
const MAX_PAUSE_RESUMES = 4;

export const ReportSchema = z.object({
  defcon: z.object({
    level: z.number().int().min(1).max(5).describe("1 = máxima gravedad, 5 = normalidad"),
    rationale: z.string().describe("Por qué se asigna ese nivel, en 2-3 frases, citando hechos concretos"),
  }),
  summary: z.string().describe("Resumen de la situación global en un párrafo"),
  conflicts: z.array(
    z.object({
      name: z.string(),
      region: z.string(),
      lat: z.number().describe("Latitud decimal del foco principal"),
      lon: z.number().describe("Longitud decimal del foco principal"),
      severity: z.enum(["critica", "alta", "media", "baja"]),
      status: z.string().describe("Estado actual en una o dos frases"),
      source_ids: z.array(z.number().int()).describe("Índices de la lista de fuentes que respaldan este punto"),
    }),
  ),
  headlines: z.array(z.string()).describe("5-8 titulares breves para el ticker"),
});

const RESEARCH_SYSTEM = `Eres un analista de geopolítica que prepara el parte de situación de un monitor público.
Usa la búsqueda web para verificar los hechos de las últimas 72 horas antes de escribir.
Cubre los conflictos armados activos y las crisis con riesgo de escalada militar.
Distingue hechos confirmados de declaraciones y no inventes cifras: si un dato no está verificado, dilo.
Escribe en español, con tono sobrio y profesional.`;

const STRUCTURE_SYSTEM = `Conviertes un parte de situación en datos para un panel.
Usa solo información presente en el parte. Las coordenadas son las del foco principal de cada conflicto.
El nivel usa la escala DEFCON como referencia orientativa (1 = guerra nuclear inminente, 5 = normalidad);
es una estimación, así que justifícala con hechos del parte y evita el alarmismo.
Los source_ids deben ser índices válidos de la lista de fuentes.`;

let current = null;
let inflight = null;
let lastError = null;

export async function getIntel({ force = false } = {}) {
  current ??= await loadJson("latest-report.json", null);
  const fresh = current && Date.now() - Date.parse(current.generatedAt) < TTL_MS;
  if (fresh && !force) return { report: current, stale: false };

  inflight ??= refresh().finally(() => {
    inflight = null;
  });
  try {
    await inflight;
    lastError = null;
    return { report: current, stale: false };
  } catch (err) {
    lastError = toHttpError(err);
    // Keep showing the previous report rather than blanking the broadcast.
    if (current) return { report: current, stale: true, error: lastError.message };
    throw lastError;
  }
}

export function currentReport() {
  return current;
}

async function refresh() {
  const client = getClient();
  const today = new Date().toISOString().slice(0, 10);
  const { text, sources } = await research(client, today);
  if (!text.trim()) throw new HttpError(502, "Claude no devolvió ningún parte de situación.");
  const structured = await structure(client, text, sources);
  const report = normalize(structured, text, sources);

  current = report;
  await saveJson("latest-report.json", report);
  // The history row also stores the fire and CO2 readings of the moment.
  await getSensors().catch(() => null);
  await recordReport(report);
  return report;
}

async function research(client, today) {
  const messages = [
    {
      role: "user",
      content: `Fecha de hoy: ${today}. Elabora el parte de situación global de hoy: conflictos armados activos, crisis con riesgo de escalada y su evolución reciente. Incluye para cada uno la región y la ubicación del foco principal.`,
    },
  ];
  const responses = [];
  let container;

  for (let attempt = 0; attempt <= MAX_PAUSE_RESUMES; attempt++) {
    const response = await client.beta.messages.create({
      ...FALLBACK_PARAMS,
      model: MODEL,
      max_tokens: 16000,
      system: RESEARCH_SYSTEM,
      output_config: { effort: "medium" },
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 8 }],
      messages,
      ...(container ? { container } : {}),
    });
    assertNotRefused(response);
    responses.push(response);
    if (response.container?.id) container = response.container.id;
    if (response.stop_reason !== "pause_turn") break;
    // A paused server-tool turn resumes when the paused content is sent back unchanged.
    messages.push({ role: "assistant", content: response.content });
  }

  return {
    text: responses.map(textOf).join(""),
    sources: collectSources(responses),
  };
}

export function collectSources(responses) {
  const byUrl = new Map();
  const add = (url, title) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url) || byUrl.has(url)) return;
    byUrl.set(url, { url, title: title || new URL(url).hostname });
  };
  for (const response of responses) {
    for (const block of response.content) {
      if (block.type === "text") {
        for (const citation of block.citations ?? []) add(citation.url, citation.title);
      } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const result of block.content) add(result.url, result.title);
      }
    }
  }
  return [...byUrl.values()].slice(0, 40);
}

async function structure(client, text, sources) {
  const sourceList = sources.map((s, i) => `[${i}] ${s.title} (${s.url})`).join("\n");
  const response = await client.beta.messages.parse({
    ...FALLBACK_PARAMS,
    model: MODEL,
    max_tokens: 16000,
    system: STRUCTURE_SYSTEM,
    output_config: { effort: "low", format: zodOutputFormat(ReportSchema) },
    messages: [
      {
        role: "user",
        content: `Parte de situación:\n\n${text}\n\nFuentes:\n${sourceList || "(sin fuentes)"}`,
      },
    ],
  });
  assertNotRefused(response);
  if (!response.parsed_output) throw new HttpError(502, "Claude devolvió un parte con un formato inesperado.");
  return response.parsed_output;
}

export function normalize(data, text, sources) {
  const conflicts = data.conflicts
    .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180)
    .map(({ source_ids, ...c }) => ({
      ...c,
      sources: [...new Set(source_ids)].filter((i) => sources[i]).map((i) => sources[i]),
    }));
  return {
    generatedAt: new Date().toISOString(),
    model: MODEL,
    defcon: { level: Math.min(5, Math.max(1, Math.round(data.defcon.level))), rationale: data.defcon.rationale },
    summary: data.summary,
    conflicts,
    headlines: data.headlines.slice(0, 12),
    sources,
    reportText: text,
  };
}

// What the browser receives: the full research text stays on the server.
export function publicReport(report) {
  if (!report) return null;
  const { reportText, ...rest } = report;
  return rest;
}

export function resetForTests() {
  current = null;
  inflight = null;
  lastError = null;
}
