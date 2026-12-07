// Open data feeds that replace the hard-coded "sensor" values of the first version.
// Each feed fails independently: a missing key or a down service blanks one reading only.

const TTL_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 15000;

export const CITIES = [
  { id: "washington", name: "Washington D. C.", lat: 38.9072, lon: -77.0369 },
  { id: "pekin", name: "Pekín", lat: 39.9042, lon: 116.4074 },
  { id: "teheran", name: "Teherán", lat: 35.6892, lon: 51.389 },
];

let cache = null;
let inflight = null;

export async function getSensors({ fetchImpl = fetch } = {}) {
  if (cache && Date.now() - Date.parse(cache.updatedAt) < TTL_MS) return cache;
  inflight ??= collect(fetchImpl).finally(() => {
    inflight = null;
  });
  cache = await inflight;
  return cache;
}

export function cachedSensors() {
  return cache;
}

async function collect(fetchImpl) {
  const [temperatures, co2, fires, headlines] = await Promise.allSettled([
    fetchTemperatures(fetchImpl),
    fetchCo2(fetchImpl),
    fetchFires(fetchImpl),
    fetchHeadlines(fetchImpl),
  ]);
  const value = (r) => (r.status === "fulfilled" ? r.value : { error: r.reason?.message ?? "Error desconocido" });
  return {
    updatedAt: new Date().toISOString(),
    temperatures: value(temperatures),
    co2: value(co2),
    fires: value(fires),
    headlines: value(headlines),
  };
}

async function get(fetchImpl, url, label) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${label} respondió ${res.status}`);
  return res;
}

// Open-Meteo, no key needed. Several coordinates in one call return an array.
export async function fetchTemperatures(fetchImpl) {
  const lat = CITIES.map((c) => c.lat).join(",");
  const lon = CITIES.map((c) => c.lon).join(",");
  const res = await get(fetchImpl, `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m`, "Open-Meteo");
  return parseTemperatures(await res.json());
}

export function parseTemperatures(json) {
  const rows = Array.isArray(json) ? json : [json];
  return {
    source: "Open-Meteo",
    cities: CITIES.map((city, i) => ({
      id: city.id,
      name: city.name,
      tempC: typeof rows[i]?.current?.temperature_2m === "number" ? rows[i].current.temperature_2m : null,
    })),
  };
}

// NOAA GML daily means at Mauna Loa: comment lines start with "#", then
// year, month, day, decimal date, CO2 ppm.
export async function fetchCo2(fetchImpl) {
  const res = await get(fetchImpl, "https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_daily_mlo.csv", "NOAA");
  return parseCo2(await res.text());
}

export function parseCo2(csv) {
  const rows = csv
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => line.split(",").map((f) => f.trim()));
  for (let i = rows.length - 1; i >= 0; i--) {
    const [y, m, d, , ppm] = rows[i];
    const value = Number(ppm);
    if (rows[i].length >= 5 && Number.isFinite(value) && value > 0) {
      return { source: "NOAA Mauna Loa", ppm: value, date: `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` };
    }
  }
  throw new Error("NOAA no devolvió mediciones");
}

// NASA FIRMS active fires over the last 24 h (VIIRS). Needs a free MAP_KEY.
export async function fetchFires(fetchImpl) {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return { source: "NASA FIRMS", error: "Falta FIRMS_MAP_KEY" };
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/VIIRS_SNPP_NRT/world/1`;
  const res = await get(fetchImpl, url, "NASA FIRMS");
  return parseFires(await res.text());
}

export function parseFires(csv) {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  const header = (lines.shift() ?? "").split(",");
  const latIdx = header.indexOf("latitude");
  const lonIdx = header.indexOf("longitude");
  if (latIdx < 0 || lonIdx < 0) throw new Error("FIRMS devolvió un formato inesperado");

  // Busiest 5° x 5° cell, so the alert names a real place instead of a fixed text.
  const cells = new Map();
  let count = 0;
  for (const line of lines) {
    const fields = line.split(",");
    const lat = Number(fields[latIdx]);
    const lon = Number(fields[lonIdx]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    count++;
    const key = `${Math.floor(lat / 5)},${Math.floor(lon / 5)}`;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  let hotspot = null;
  for (const [key, n] of cells) {
    if (!hotspot || n > hotspot.count) {
      const [la, lo] = key.split(",").map(Number);
      hotspot = { lat: la * 5 + 2.5, lon: lo * 5 + 2.5, count: n };
    }
  }
  return { source: "NASA FIRMS (VIIRS, 24 h)", count, hotspot };
}

// GDELT DOC 2.0: Spanish-language articles about armed conflict from the last 24 h.
export async function fetchHeadlines(fetchImpl) {
  const query = encodeURIComponent("(guerra OR ataque OR militar OR conflicto) sourcelang:spanish");
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${query}&mode=artlist&format=json&maxrecords=20&sort=datedesc&timespan=24h`;
  const res = await get(fetchImpl, url, "GDELT");
  return parseHeadlines(await res.text());
}

export function parseHeadlines(body) {
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    // GDELT answers rate limits and query errors with plain text.
    throw new Error(`GDELT: ${body.slice(0, 120)}`);
  }
  const seen = new Set();
  const items = [];
  for (const a of json.articles ?? []) {
    const title = typeof a.title === "string" ? a.title.trim() : "";
    if (!title || seen.has(title) || !/^https?:\/\//i.test(a.url ?? "")) continue;
    seen.add(title);
    items.push({ title, url: a.url, domain: a.domain ?? "" });
  }
  return { source: "GDELT", items: items.slice(0, 12) };
}

export function resetForTests() {
  cache = null;
  inflight = null;
}
