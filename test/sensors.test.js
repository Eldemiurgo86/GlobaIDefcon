import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTemperatures, parseCo2, parseFires, parseHeadlines, getSensors, resetForTests } from "../lib/sensors.js";

test("Open-Meteo multi-location response maps to the three cities", () => {
  const out = parseTemperatures([
    { current: { temperature_2m: 3.4 } },
    { current: { temperature_2m: -1 } },
    { current: {} },
  ]);
  assert.deepEqual(out.cities.map((c) => c.tempC), [3.4, -1, null]);
});

test("NOAA CSV returns the last valid daily mean", () => {
  const csv = "# comment\n# more\n2025,11,30,2025.9137,424.81\n2025,12,1,2025.9164,425.02\n2025,12,2,2025.9192,-999.99\n";
  assert.deepEqual(parseCo2(csv), { source: "NOAA Mauna Loa", ppm: 425.02, date: "2025-12-01" });
  assert.throws(() => parseCo2("# only comments\n"));
});

test("FIRMS CSV counts detections and finds the busiest 5° cell", () => {
  const csv = [
    "latitude,longitude,bright_ti4,scan",
    "-8.1,-62.2,330,0.4",
    "-8.3,-61.9,331,0.4",
    "-9.9,-60.1,329,0.4",
    "45.1,10.2,320,0.4",
    "bad,row",
  ].join("\n");
  const out = parseFires(csv);
  assert.equal(out.count, 4);
  assert.deepEqual(out.hotspot, { lat: -7.5, lon: -62.5, count: 3 });
  assert.throws(() => parseFires("foo,bar\n1,2"));
});

test("GDELT headlines are deduplicated and only keep http(s) links", () => {
  const body = JSON.stringify({
    articles: [
      { title: "Ataque en la frontera", url: "https://a.example/1", domain: "a.example" },
      { title: "Ataque en la frontera", url: "https://b.example/2", domain: "b.example" },
      { title: "Enlace malicioso", url: "javascript:alert(1)" },
      { title: "  ", url: "https://c.example" },
    ],
  });
  assert.deepEqual(parseHeadlines(body).items, [{ title: "Ataque en la frontera", url: "https://a.example/1", domain: "a.example" }]);
  assert.throws(() => parseHeadlines("Please limit requests to one every 5 seconds"), /GDELT/);
});

test("one failing feed does not blank the others", async () => {
  resetForTests();
  delete process.env.FIRMS_MAP_KEY;
  const fetchImpl = async (url) => {
    if (url.includes("open-meteo")) return new Response(JSON.stringify([{ current: { temperature_2m: 1 } }]));
    if (url.includes("noaa")) return new Response("boom", { status: 500 });
    return new Response(JSON.stringify({ articles: [] }));
  };
  const out = await getSensors({ fetchImpl });
  assert.equal(out.temperatures.cities[0].tempC, 1);
  assert.match(out.co2.error, /NOAA respondió 500/);
  assert.equal(out.fires.error, "Falta FIRMS_MAP_KEY");
  assert.deepEqual(out.headlines.items, []);
  resetForTests();
});
