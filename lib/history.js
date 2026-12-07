import { loadJson, saveJson } from "./store.js";
import { cachedSensors } from "./sensors.js";

// One row per generated report. Stored locally in data/history.json and, when
// SHEETS_WEBHOOK_URL is set, in a Google Sheet through the Apps Script in
// integrations/google-apps-script.gs, which also emails the admin on escalation.

const LOCAL_LIMIT = 500;
const TIMEOUT_MS = 15000;

export function toEntry(report, sensors) {
  return {
    time: report.generatedAt,
    level: report.defcon.level,
    conflicts: report.conflicts.length,
    critical: report.conflicts.filter((c) => c.severity === "critica").length,
    fires: typeof sensors?.fires?.count === "number" ? sensors.fires.count : null,
    co2: typeof sensors?.co2?.ppm === "number" ? sensors.co2.ppm : null,
    summary: report.summary.slice(0, 500),
    rationale: report.defcon.rationale.slice(0, 500),
  };
}

// A lower DEFCON number is more serious.
export function isEscalation(previous, entry) {
  return Boolean(previous) && entry.level < previous.level;
}

export async function recordReport(report, { fetchImpl = fetch } = {}) {
  const entry = toEntry(report, cachedSensors());
  const history = await getHistory(1, { fetchImpl });
  const previous = history.at(-1) ?? null;
  const escalated = isEscalation(previous, entry);

  const local = await loadJson("history.json", []);
  local.push(entry);
  await saveJson("history.json", local.slice(-LOCAL_LIMIT));

  const webhook = process.env.SHEETS_WEBHOOK_URL;
  if (webhook) {
    try {
      const res = await fetchImpl(webhook, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          token: process.env.SHEETS_WEBHOOK_TOKEN ?? "",
          entry,
          escalated,
          previousLevel: previous?.level ?? null,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) console.warn(`Google Sheets respondió ${res.status}`);
    } catch (err) {
      console.warn(`No se pudo registrar en Google Sheets: ${err.message}`);
    }
  }
  return { entry, escalated };
}

export async function getHistory(limit = 100, { fetchImpl = fetch } = {}) {
  const webhook = process.env.SHEETS_WEBHOOK_URL;
  if (webhook) {
    try {
      const url = new URL(webhook);
      url.searchParams.set("token", process.env.SHEETS_WEBHOOK_TOKEN ?? "");
      url.searchParams.set("limit", String(limit));
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.entries)) return json.entries.map(sanitizeEntry).filter(Boolean);
      }
    } catch (err) {
      console.warn(`No se pudo leer el historial de Google Sheets: ${err.message}`);
    }
  }
  const local = await loadJson("history.json", []);
  return local.slice(-limit).map(sanitizeEntry).filter(Boolean);
}

function sanitizeEntry(e) {
  const level = Number(e?.level);
  if (!e || !Number.isInteger(level) || level < 1 || level > 5 || Number.isNaN(Date.parse(e.time))) return null;
  const num = (v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    time: new Date(e.time).toISOString(),
    level,
    conflicts: num(e.conflicts),
    critical: num(e.critical),
    fires: num(e.fires),
    co2: num(e.co2),
  };
}
