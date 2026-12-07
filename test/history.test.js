import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { recordReport, getHistory, isEscalation } from "../lib/history.js";

const report = (level, time = new Date().toISOString()) => ({
  generatedAt: time,
  defcon: { level, rationale: "motivo" },
  summary: "resumen",
  conflicts: [{ severity: "critica" }, { severity: "media" }],
});

beforeEach(() => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "defcon-"));
  delete process.env.SHEETS_WEBHOOK_URL;
});

test("a lower level number is an escalation", () => {
  assert.equal(isEscalation({ level: 3 }, { level: 2 }), true);
  assert.equal(isEscalation({ level: 2 }, { level: 3 }), false);
  assert.equal(isEscalation(null, { level: 1 }), false);
});

test("reports are stored locally and flagged when they escalate", async () => {
  const first = await recordReport(report(4, "2026-12-01T10:00:00Z"));
  const second = await recordReport(report(3, "2026-12-01T11:00:00Z"));
  assert.equal(first.escalated, false);
  assert.equal(second.escalated, true);
  assert.equal(second.entry.critical, 1);
  const history = await getHistory(10);
  assert.deepEqual(history.map((e) => e.level), [4, 3]);
});

test("the Sheets webhook receives the entry and the escalation flag", async () => {
  process.env.SHEETS_WEBHOOK_URL = "https://script.example/exec";
  process.env.SHEETS_WEBHOOK_TOKEN = "secreto";
  const posts = [];
  const fetchImpl = async (url, init = {}) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(init.body));
      return new Response("{}");
    }
    assert.equal(new URL(url).searchParams.get("token"), "secreto");
    return new Response(JSON.stringify({ entries: [{ time: "2026-12-01T10:00:00Z", level: 4, conflicts: 2 }, { time: "x", level: 9 }] }));
  };
  const out = await recordReport(report(2), { fetchImpl });
  assert.equal(out.escalated, true);
  assert.equal(posts[0].token, "secreto");
  assert.equal(posts[0].previousLevel, 4);
  assert.equal(posts[0].entry.level, 2);

  // Malformed rows coming back from the sheet are dropped.
  const history = await getHistory(10, { fetchImpl });
  assert.equal(history.length, 1);
});
