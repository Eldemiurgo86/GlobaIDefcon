import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Best-effort JSON persistence. Locally this is ./data; on Vercel only /tmp is
// writable and it does not survive between instances, which is why the history
// can also live in Google Sheets (see lib/history.js).
function dataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  return process.env.VERCEL ? "/tmp/defcon-data" : path.resolve("data");
}

export async function loadJson(name, fallback) {
  try {
    return JSON.parse(await readFile(path.join(dataDir(), name), "utf8"));
  } catch {
    return fallback;
  }
}

export async function saveJson(name, value) {
  try {
    await mkdir(dataDir(), { recursive: true });
    await writeFile(path.join(dataDir(), name), JSON.stringify(value));
  } catch (err) {
    console.warn(`No se pudo guardar ${name}: ${err.message}`);
  }
}
