import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { setClient } from "../lib/claude.js";
import { getIntel, publicReport, resetForTests } from "../lib/intel.js";
import { runAnalyst } from "../lib/analyst.js";

const message = (content, stop_reason = "end_turn", extra = {}) => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content,
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10 },
  ...extra,
});

const structured = {
  defcon: { level: 3, rationale: "Hay dos frentes activos con riesgo de escalada." },
  summary: "Resumen del día.",
  conflicts: [
    { name: "Frente A", region: "Europa del Este", lat: 48.5, lon: 37.9, severity: "critica", status: "Combates.", source_ids: [0, 0, 7] },
    { name: "Inválido", region: "X", lat: 123, lon: 0, severity: "baja", status: "-", source_ids: [] },
  ],
  headlines: ["Titular uno", "Titular dos"],
};

// Answers the Anthropic SDK through a mocked fetch and records every request body.
function mockClient(responses) {
  const requests = [];
  const client = new Anthropic({
    apiKey: "test-key",
    maxRetries: 0,
    fetch: async (url, init) => {
      requests.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
    },
  });
  return { client, requests };
}

beforeEach(() => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "defcon-"));
  process.env.FIRMS_MAP_KEY = "";
  resetForTests();
});

test("a report is researched with web search, resumed after pause_turn and structured", async (t) => {
  // Sensors are fetched while recording history; keep them offline.
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const { client, requests } = mockClient([
    {
      body: message(
        [
          { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "conflictos" } },
          {
            type: "web_search_tool_result",
            tool_use_id: "srvtoolu_1",
            content: [
              { type: "web_search_result", url: "https://news.example/a", title: "Fuente A", encrypted_content: "x", page_age: null },
              { type: "web_search_result", url: "javascript:alert(1)", title: "Mala", encrypted_content: "x", page_age: null },
            ],
          },
        ],
        "pause_turn",
        { container: { id: "container_1", expires_at: "2026-12-07T00:00:00Z" } },
      ),
    },
    {
      body: message([
        {
          type: "text",
          text: "Parte: hay combates.",
          citations: [{ type: "web_search_result_location", url: "https://news.example/b", title: "Fuente B", cited_text: "x", encrypted_index: "y" }],
        },
      ]),
    },
    { body: message([{ type: "text", text: JSON.stringify(structured) }]) },
  ]);
  setClient(client);

  const { report, stale } = await getIntel();
  assert.equal(stale, false);

  const [first, resume, shape] = requests;
  assert.equal(first.body.model, "claude-opus-5-5");
  assert.equal(first.body.fallbacks, "default");
  assert.match(first.headers.get("anthropic-beta"), /server-side-fallback-2026-07-01/);
  assert.deepEqual(first.body.tools, [{ type: "web_search_20260318", name: "web_search", max_uses: 8 }]);
  assert.equal(first.body.thinking, undefined);

  // The paused turn is sent back unchanged, with the container, and no extra user message.
  assert.equal(resume.body.container, "container_1");
  assert.equal(resume.body.messages.length, 2);
  assert.equal(resume.body.messages[1].role, "assistant");

  assert.equal(shape.body.output_config.format.type, "json_schema");
  assert.match(shape.body.messages[0].content, /\[0\] Fuente A \(https:\/\/news\.example\/a\)/);
  assert.match(shape.body.messages[0].content, /\[1\] Fuente B/);

  assert.equal(report.defcon.level, 3);
  assert.equal(report.conflicts.length, 1, "out-of-range coordinates are dropped");
  assert.deepEqual(report.conflicts[0].sources, [{ url: "https://news.example/a", title: "Fuente A" }]);
  assert.equal(report.sources.length, 2);
  assert.equal(publicReport(report).reportText, undefined);

  // Cached: a second call makes no request.
  await getIntel();
  assert.equal(requests.length, 3);
});

test("a failed refresh keeps serving the previous report as stale", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  setClient(
    mockClient([
      { body: message([{ type: "text", text: "Parte." }]) },
      { body: message([{ type: "text", text: JSON.stringify(structured) }]) },
      { status: 429, body: { type: "error", error: { type: "rate_limit_error", message: "slow down" } } },
    ]).client,
  );
  await getIntel();
  const second = await getIntel({ force: true });
  assert.equal(second.stale, true);
  assert.match(second.error, /Límite de uso/);
  assert.equal(second.report.defcon.level, 3);
});

test("a refusal is reported instead of an empty answer", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  setClient(
    mockClient([
      { body: message([{ type: "text", text: "Parte." }]) },
      { body: message([{ type: "text", text: JSON.stringify(structured) }]) },
      { body: message([], "refusal", { stop_details: { type: "refusal", category: null, explanation: null } }) },
    ]).client,
  );
  await getIntel();
  await assert.rejects(runAnalyst("summary"), { status: 422 });
});

test("analyst questions are validated before calling Claude", async () => {
  await assert.rejects(runAnalyst("ask", "   "), { status: 400 });
  await assert.rejects(runAnalyst("ask", "x".repeat(601)), { status: 400 });
  await assert.rejects(runAnalyst("hack"), { status: 400 });
});
