import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${PORT}`;
let child;

before(async () => {
  child = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      PORT: String(PORT),
      ADMIN_TOKEN: "token-de-prueba",
      ANTHROPIC_API_KEY: "",
      DATA_DIR: mkdtempSync(path.join(tmpdir(), "defcon-")),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => d.toString().includes("Monitor en") && resolve());
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
});

after(() => child?.kill());

test("serves the page and assets with security headers", async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /connect-src 'self'/);
  const html = await page.text();
  assert.doesNotMatch(html, /AIza/, "no API key in the page");
  assert.equal((await fetch(`${base}/assets/app.js`)).status, 200);
});

test("does not serve secrets, source or data files", async () => {
  for (const p of ["/.env", "/.env.example", "/lib/intel.js", "/package.json", "/data/history.json", "/assets/../server.js", "/%2e%2e/server.js"]) {
    assert.equal((await fetch(`${base}${p}`)).status, 404, p);
  }
});

test("admin endpoints need the token", async () => {
  assert.equal((await fetch(`${base}/api/admin`, { method: "POST" })).status, 401);
  assert.equal((await fetch(`${base}/api/intel`, { method: "POST" })).status, 401);
  assert.equal((await fetch(`${base}/api/analyst`, { method: "POST", body: "{}" })).status, 401);
  const ok = await fetch(`${base}/api/admin`, { method: "POST", headers: { Authorization: "Bearer token-de-prueba" } });
  assert.equal(ok.status, 200);
});

test("without an Anthropic key the report endpoint says what is missing", async () => {
  const res = await fetch(`${base}/api/intel`);
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /ANTHROPIC_API_KEY/);
});

test("unknown API routes and methods are rejected", async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/sensors`, { method: "DELETE" })).status, 405);
});
