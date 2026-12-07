const NS = "http://www.w3.org/2000/svg";
const W = 300;
const H = 80;
const PAD = { top: 8, right: 34, bottom: 14, left: 4 };

function svgEl(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Small time-series chart. `invert` puts the minimum value at the top, which is how
// the DEFCON scale reads (1 is the most serious). `step` draws a step line for
// levels that change discretely.
export function drawChart(svg, points, { min, max, invert = false, step = false, format = String, colorFor } = {}) {
  svg.replaceChildren();
  if (points.length < 2) return false;

  const t0 = points[0].t;
  const t1 = points.at(-1).t;
  const values = points.map((p) => p.v);
  const lo = min ?? Math.min(...values);
  const hi = max ?? Math.max(...values);
  const span = hi - lo || 1;
  const x = (t) => PAD.left + ((t - t0) / (t1 - t0 || 1)) * (W - PAD.left - PAD.right);
  const y = (v) => {
    const r = (v - lo) / span;
    return PAD.top + (invert ? r : 1 - r) * (H - PAD.top - PAD.bottom);
  };

  // Gridlines at the extremes only, labelled at the right edge.
  for (const v of [lo, hi]) {
    svg.append(svgEl("line", { x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v), class: "chart-grid" }));
    const label = svgEl("text", { x: W - PAD.right + 4, y: y(v) + 3, class: "chart-axis" });
    label.textContent = format(v);
    svg.append(label);
  }

  let d = `M${x(points[0].t)},${y(points[0].v)}`;
  for (let i = 1; i < points.length; i++) {
    if (step) d += `H${x(points[i].t)}V${y(points[i].v)}`;
    else d += `L${x(points[i].t)},${y(points[i].v)}`;
  }
  svg.append(svgEl("path", { d, class: "chart-line" }));

  const last = points.at(-1);
  svg.append(svgEl("circle", { cx: x(last.t), cy: y(last.v), r: 3.5, fill: colorFor?.(last.v) ?? "currentColor" }));

  const start = svgEl("text", { x: PAD.left, y: H - 2, class: "chart-axis" });
  start.textContent = new Date(t0).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  const end = svgEl("text", { x: W - PAD.right, y: H - 2, class: "chart-axis", "text-anchor": "end" });
  end.textContent = "ahora";
  svg.append(start, end);
  return true;
}
