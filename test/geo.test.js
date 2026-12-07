import { test } from "node:test";
import assert from "node:assert/strict";
import { latLonToXYZ, xyzToLatLon, toUTM, formatDMS, formatUTM } from "../assets/geo.js";

test("lat/lon survive a round trip through globe coordinates", () => {
  for (const [lat, lon] of [[0, 0], [40.4168, -3.7038], [-33.86, 151.21], [64.1, -21.9], [-0.5, 179.9], [10, -179.9]]) {
    const back = xyzToLatLon(latLonToXYZ(lat, lon, 5));
    assert.ok(Math.abs(back.lat - lat) < 1e-9, `lat ${lat}`);
    assert.ok(Math.abs(back.lon - lon) < 1e-9, `lon ${lon}`);
  }
});

test("UTM at the central meridian of zone 31 on the equator", () => {
  assert.deepEqual(toUTM(0, 3), { zone: 31, band: "N", easting: 500000, northing: 0 });
});

// Independent oracle: Krüger n-series for transverse Mercator (Karney 2011).
function krugerUTM(lat, lon, zone) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, n = f / (2 - f);
  const A = (a / (1 + n)) * (1 + n * n / 4 + n ** 4 / 64);
  const alpha = [0, n / 2 - (2 * n * n) / 3 + (5 * n ** 3) / 16, (13 * n * n) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
  const D = Math.PI / 180;
  const phi = lat * D;
  const lam = (lon - ((zone - 1) * 6 - 180 + 3)) * D;
  const e = Math.sqrt(f * (2 - f));
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi = Math.atan(t / Math.cos(lam));
  const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let E = eta, N = xi;
  for (let j = 1; j <= 3; j++) {
    E += alpha[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    N += alpha[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { easting: 500000 + k0 * A * E, northing: k0 * A * N + (lat < 0 ? 10000000 : 0) };
}

test("UTM agrees with an independent Krüger series to the metre", () => {
  for (const [lat, lon] of [[48.85837, 2.294481], [38.8895, -77.0353], [-33.8688, 151.2093], [60, 5], [70, 26], [-54.8, -68.3], [1.29, 103.85]]) {
    const utm = toUTM(lat, lon);
    const ref = krugerUTM(lat, lon, utm.zone);
    assert.ok(Math.abs(utm.easting - ref.easting) <= 1, `easting ${lat},${lon}`);
    assert.ok(Math.abs(utm.northing - ref.northing) <= 1, `northing ${lat},${lon}`);
  }
  assert.equal(`${toUTM(48.85837, 2.294481).zone}${toUTM(48.85837, 2.294481).band}`, "31U");
});

test("UTM handles the southern hemisphere, Norway and the poles", () => {
  const sydney = toUTM(-33.8688, 151.2093);
  assert.equal(`${sydney.zone}${sydney.band}`, "56H");
  assert.ok(sydney.northing > 6000000 && sydney.northing < 7000000);
  assert.equal(toUTM(60, 5).zone, 32);
  assert.equal(toUTM(85, 0), null);
  assert.equal(formatUTM(-85, 0), "UTM no aplica en latitudes polares");
});

test("DMS formatting carries seconds and uses N/S/E/O", () => {
  assert.equal(formatDMS(40.5, -3.75), "40°30′00″ N  3°45′00″ O");
  assert.equal(formatDMS(-0.99999, 0), "1°00′00″ S  0°00′00″ E");
});
