// Pure geographic helpers shared by the globe and the tests (no three.js dependency).

const D = Math.PI / 180;

// Matches three.js SphereGeometry UVs with an equirectangular texture.
export function latLonToXYZ(lat, lon, r) {
  const phi = (90 - lat) * D;
  const theta = (lon + 180) * D;
  return {
    x: -r * Math.sin(phi) * Math.cos(theta),
    y: r * Math.cos(phi),
    z: r * Math.sin(phi) * Math.sin(theta),
  };
}

export function xyzToLatLon({ x, y, z }) {
  const r = Math.hypot(x, y, z);
  const lat = 90 - Math.acos(Math.max(-1, Math.min(1, y / r))) / D;
  let lon = Math.atan2(z, -x) / D - 180;
  if (lon < -180) lon += 360;
  return { lat, lon };
}

function dms(value, pos, neg) {
  const abs = Math.abs(value);
  let deg = Math.floor(abs);
  let min = Math.floor((abs - deg) * 60);
  let sec = Math.round(((abs - deg) * 60 - min) * 60);
  if (sec === 60) { sec = 0; min++; }
  if (min === 60) { min = 0; deg++; }
  return `${deg}°${String(min).padStart(2, "0")}′${String(sec).padStart(2, "0")}″ ${value >= 0 ? pos : neg}`;
}

export function formatDMS(lat, lon) {
  return `${dms(lat, "N", "S")}  ${dms(lon, "E", "O")}`;
}

// WGS84 latitude/longitude to UTM (Snyder's transverse Mercator series).
// UTM is defined between 80°S and 84°N; outside that range it returns null.
export function toUTM(lat, lon) {
  if (lat < -80 || lat > 84) return null;
  lon = ((lon + 180) % 360 + 360) % 360 - 180;

  let zone = Math.floor((lon + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  if (lat >= 72) {
    if (lon >= 0 && lon < 9) zone = 31;
    else if (lon >= 9 && lon < 21) zone = 33;
    else if (lon >= 21 && lon < 33) zone = 35;
    else if (lon >= 33 && lon < 42) zone = 37;
  }
  const bands = "CDEFGHJKLMNPQRSTUVWX";
  const band = bands[Math.min(19, Math.floor((lat + 80) / 8))];

  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const phi = lat * D;
  const lambda0 = ((zone - 1) * 6 - 180 + 3) * D;

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lon * D - lambda0);
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));

  const easting =
    k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let northing =
    k0 *
    (M +
      N *
        Math.tan(phi) *
        (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) northing += 10000000;

  return { zone, band, easting: Math.round(easting), northing: Math.round(northing) };
}

export function formatUTM(lat, lon) {
  const utm = toUTM(lat, lon);
  if (!utm) return "UTM no aplica en latitudes polares";
  return `UTM ${utm.zone}${utm.band} ${utm.easting} ${utm.northing}`;
}
