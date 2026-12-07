import { createGlobe } from "./globe.js";
import { formatDMS, formatUTM } from "./geo.js";
import { drawChart } from "./charts.js";
import { el, sourceLink, renderMarkdown } from "./render.js";

const $ = (id) => document.getElementById(id);

const LEVEL_LABELS = {
  1: "Máxima alerta",
  2: "Riesgo grave de escalada",
  3: "Tensión elevada",
  4: "Vigilancia reforzada",
  5: "Situación normal",
};
const LEVEL_COLORS = { 1: "#f4f4ee", 2: "#e5483d", 3: "#e9c23a", 4: "#3fae6a", 5: "#3d7fe0" };
const SEVERITY_LABELS = { critica: "Crítica", alta: "Alta", media: "Media", baja: "Baja" };

const INTEL_POLL_MS = 5 * 60 * 1000;
const SENSOR_POLL_MS = 15 * 60 * 1000;

const state = { report: null, sensors: null, token: storage("session", "get", "adminToken") };

// Browser storage can be blocked (private mode, OBS profiles); never let that break the panel.
function storage(kind, op, key, value) {
  try {
    const s = kind === "session" ? window.sessionStorage : window.localStorage;
    if (op === "get") return s.getItem(key);
    if (op === "set") s.setItem(key, value);
    if (op === "remove") s.removeItem(key);
  } catch {
    return null;
  }
  return null;
}

async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (state.token && method !== "GET") headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(`api/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || `Error ${res.status}`), { status: res.status });
  return json;
}

/* ---------- Clocks ---------- */

const CLOCKS = { utc: "UTC", washington: "America/New_York", pekin: "Asia/Shanghai", teheran: "Asia/Tehran" };
function tick() {
  const now = new Date();
  for (const [id, timeZone] of Object.entries(CLOCKS)) {
    $(`clock-${id}`).textContent = now.toLocaleTimeString("es-ES", { hour12: false, timeZone });
  }
}

/* ---------- Globe ---------- */

const tip = $("marker-tip");
let globe = null;
try {
  globe = createGlobe($("globe"), {
    onPointer(pos) {
      if (!pos) return;
      $("coords-dms").textContent = formatDMS(pos.lat, pos.lon);
      $("coords-utm").textContent = formatUTM(pos.lat, pos.lon);
    },
    onMarkerHover(conflict, event) {
      if (!conflict) {
        tip.hidden = true;
        return;
      }
      tip.textContent = `${conflict.name}, ${SEVERITY_LABELS[conflict.severity].toLowerCase()}`;
      tip.style.left = `${event.clientX + 14}px`;
      tip.style.top = `${event.clientY + 14}px`;
      tip.hidden = false;
    },
    onMarkerClick(conflict) {
      const item = document.querySelector(`[data-conflict="${CSS.escape(conflict.name)}"]`);
      if (item) {
        item.scrollIntoView({ behavior: "smooth", block: "nearest" });
        item.classList.add("is-flash");
        setTimeout(() => item.classList.remove("is-flash"), 1600);
      }
    },
  });
} catch (err) {
  console.error(err);
  $("coords-dms").textContent = "El globo necesita WebGL";
}

/* ---------- Report ---------- */

function renderReport(report, { stale, error }) {
  state.report = report;
  const alert = $("alert");
  if (!report) {
    $("intel-meta").textContent = error || "Todavía no hay parte de situación.";
    return;
  }

  const level = report.defcon.level;
  alert.dataset.level = String(level);
  alert.style.setProperty("--level-color", LEVEL_COLORS[level]);
  $("level-number").textContent = String(level);
  $("level-label").textContent = LEVEL_LABELS[level];

  const when = new Date(report.generatedAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
  $("intel-meta").textContent = stale
    ? `Parte del ${when}. No se pudo actualizar: ${error}`
    : `Actualizado el ${when}. Generado por IA a partir de fuentes públicas.`;
  $("intel-meta").classList.toggle("is-warning", Boolean(stale));

  $("summary").textContent = report.summary;
  $("rationale").textContent = report.defcon.rationale;

  const order = { critica: 0, alta: 1, media: 2, baja: 3 };
  const conflicts = [...report.conflicts].sort((a, b) => order[a.severity] - order[b.severity]);
  $("conflicts-title").hidden = conflicts.length === 0;
  $("conflicts").replaceChildren(
    ...conflicts.map((c) => {
      const links = c.sources.map(sourceLink).filter(Boolean);
      return el(
        "li",
        { class: `conflict sev-${c.severity}`, "data-conflict": c.name },
        el(
          "button",
          { type: "button", class: "conflict-name", title: "Mostrar en el globo" },
          el("span", { class: "sev-dot", "aria-hidden": "true" }),
          el("span", { text: c.name }),
        ),
        el("p", { class: "conflict-meta", text: `${c.region}. Gravedad ${SEVERITY_LABELS[c.severity].toLowerCase()}.` }),
        el("p", { class: "conflict-status", text: c.status }),
        links.length ? el("p", { class: "conflict-sources" }, ...links.flatMap((a, i) => (i ? [" ", a] : [a]))) : null,
      );
    }),
  );
  $("conflicts").querySelectorAll(".conflict-name").forEach((button, i) => {
    button.addEventListener("click", () => globe?.focus(conflicts[i].lat, conflicts[i].lon));
  });

  const sources = report.sources.map(sourceLink).filter(Boolean);
  $("sources-box").hidden = sources.length === 0;
  $("sources-count").textContent = String(sources.length);
  $("sources").replaceChildren(...sources.map((a) => el("li", {}, a)));

  globe?.setConflicts(conflicts);
  // On first load, turn the most serious conflict towards the viewer.
  if (!state.focused && conflicts.length) {
    globe?.focus(conflicts[0].lat, conflicts[0].lon);
    state.focused = true;
  }
  renderTicker();
}

async function loadIntel(force = false) {
  try {
    const data = await api("intel", force ? { method: "POST" } : {});
    renderReport(data.report, data);
    loadHistory();
  } catch (err) {
    if (force) throw err;
    if (!state.report) $("intel-meta").textContent = err.message;
  }
}

/* ---------- Sensors ---------- */

const fmt = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

async function loadSensors() {
  let data;
  try {
    data = await api("sensors");
  } catch (err) {
    $("sensor-meta").textContent = `Indicadores no disponibles: ${err.message}`;
    return;
  }
  state.sensors = data;

  for (const city of data.temperatures.cities ?? []) {
    $(`temp-${city.id}`).textContent = city.tempC === null ? "sin dato" : `${fmt.format(city.tempC)} °C`;
  }
  $("co2").textContent = data.co2.ppm ? `${fmt.format(data.co2.ppm)} ppm` : "sin dato";
  if (data.co2.date) $("co2").title = `Medición del ${data.co2.date}`;

  const fires = data.fires;
  $("fires").textContent = typeof fires.count === "number" ? fires.count.toLocaleString("es-ES") : "sin dato";
  $("hotspot").hidden = !fires.hotspot;
  if (fires.hotspot) {
    const { lat, lon, count } = fires.hotspot;
    $("hotspot").textContent = `Mayor concentración de calor: ${count.toLocaleString("es-ES")} detecciones en torno a ${formatDMS(lat, lon)}.`;
  }

  const missing = [
    data.temperatures.error && `temperaturas (${data.temperatures.error})`,
    data.co2.error && `CO₂ (${data.co2.error})`,
    (fires.error) && `incendios (${fires.error})`,
  ].filter(Boolean);
  const when = new Date(data.updatedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  $("sensor-meta").textContent =
    `Open-Meteo, NOAA y NASA FIRMS, consultados a las ${when}.` + (missing.length ? ` Sin datos de ${missing.join(", ")}.` : "");
  renderTicker();
}

/* ---------- History ---------- */

async function loadHistory() {
  let entries;
  try {
    ({ entries } = await api("history?limit=168"));
  } catch {
    return;
  }
  const since = Date.now() - 7 * 24 * 3600 * 1000;
  const rows = entries.map((e) => ({ ...e, t: Date.parse(e.time) })).filter((e) => e.t >= since);
  const drewLevel = drawChart(
    $("chart-level"),
    rows.map((e) => ({ t: e.t, v: e.level })),
    { min: 1, max: 5, invert: true, step: true, colorFor: (v) => LEVEL_COLORS[v] },
  );
  const drewConflicts = drawChart(
    $("chart-conflicts"),
    rows.filter((e) => e.conflicts !== null).map((e) => ({ t: e.t, v: e.conflicts })),
    { min: 0 },
  );
  $("trends-empty").hidden = drewLevel || drewConflicts;
}

/* ---------- Ticker ---------- */

function renderTicker() {
  const gdelt = state.sensors?.headlines?.items ?? [];
  const items = gdelt.length
    ? gdelt.map((h) => (h.domain ? `${h.title} (${h.domain})` : h.title))
    : state.report?.headlines ?? [];
  if (!items.length) return;
  const text = items.join("   ///   ");
  const ticker = $("ticker");
  ticker.textContent = text;
  // Constant reading speed whatever the length of the text.
  ticker.style.setProperty("--ticker-duration", `${Math.max(30, text.length / 9)}s`);
}

/* ---------- News stream box (OBS chroma) ---------- */

function applyNewsStream() {
  const param = new URLSearchParams(location.search).get("newsstream");
  const on = param !== null ? param === "1" : storage("local", "get", "newsstream") === "1";
  document.body.classList.toggle("newsstream-on", on);
  $("newsstream-toggle").checked = on;
}

$("newsstream-toggle").addEventListener("change", (e) => {
  storage("local", "set", "newsstream", e.target.checked ? "1" : "0");
  document.body.classList.toggle("newsstream-on", e.target.checked);
});

/* ---------- Admin ---------- */

const adminDialog = $("admin-dialog");

function setAdmin(token) {
  state.token = token;
  if (token) storage("session", "set", "adminToken", token);
  else storage("session", "remove", "adminToken");
  document.body.classList.toggle("is-admin", Boolean(token));
  $("admin-open").textContent = token ? "Modo administrador" : "Administrar";
}

$("admin-open").addEventListener("click", () => {
  if (state.token) {
    $("ask-input").focus();
    return;
  }
  $("admin-error").textContent = "";
  adminDialog.showModal();
});
$("admin-cancel").addEventListener("click", () => adminDialog.close());
$("admin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = $("admin-token").value;
  state.token = token;
  try {
    await api("admin", { method: "POST" });
    setAdmin(token);
    $("admin-token").value = "";
    adminDialog.close();
  } catch (err) {
    state.token = null;
    $("admin-error").textContent = err.message;
  }
});
$("admin-logout").addEventListener("click", () => setAdmin(null));

function status(message) {
  $("admin-status").textContent = message;
}

async function adminAction(label, fn) {
  const buttons = document.querySelectorAll(".admin-tools button");
  buttons.forEach((b) => (b.disabled = true));
  status(`${label}…`);
  try {
    await fn();
    status("");
  } catch (err) {
    if (err.status === 401) setAdmin(null);
    status(err.message);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

const RESULT_TITLES = {
  summary: "Resumen ejecutivo",
  forecast: "Previsión de escenarios",
  translate: "Situation report (English)",
};

function showResult(title, text) {
  $("result-title").textContent = title;
  $("result-body").replaceChildren(renderMarkdown(text));
  $("result-dialog").showModal();
}

document.querySelectorAll(".actions [data-mode]").forEach((button) => {
  button.addEventListener("click", () =>
    adminAction("Consultando al analista", async () => {
      const { text } = await api("analyst", { method: "POST", body: { mode: button.dataset.mode } });
      showResult(RESULT_TITLES[button.dataset.mode], text);
    }),
  );
});

$("ask-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const query = $("ask-input").value.trim();
  if (!query) return;
  adminAction("Consultando al analista", async () => {
    const { text } = await api("analyst", { method: "POST", body: { mode: "ask", query } });
    $("ask-input").value = "";
    showResult(query, text);
  });
});

$("refresh").addEventListener("click", () =>
  adminAction("Generando un parte nuevo; puede tardar un par de minutos", () => loadIntel(true)),
);

$("speak").addEventListener("click", () => {
  if (!state.report || !("speechSynthesis" in window)) {
    status("Este navegador no puede leer en voz alta.");
    return;
  }
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(
    `Nivel estimado ${state.report.defcon.level}: ${LEVEL_LABELS[state.report.defcon.level]}. ${state.report.summary}`,
  );
  utterance.lang = "es-ES";
  utterance.voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith("es")) ?? null;
  utterance.rate = 0.95;
  speechSynthesis.speak(utterance);
});

/* ---------- Start ---------- */

setAdmin(state.token);
applyNewsStream();
tick();
setInterval(tick, 1000);
loadIntel();
loadSensors();
setInterval(loadIntel, INTEL_POLL_MS);
setInterval(loadSensors, SENSOR_POLL_MS);
