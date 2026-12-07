/* global THREE */
import { latLonToXYZ, xyzToLatLon } from "./geo.js";

const RADIUS = 5;
const SEVERITY_COLORS = { critica: 0xff4b3e, alta: 0xff9a3c, media: 0xf2c94c, baja: 0x8fd3ff };
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createGlobe(container, { onPointer, onMarkerHover, onMarkerClick }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  camera.position.set(0, 3, 16);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);

  scene.add(new THREE.AmbientLight(0xbfd8ff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(6, 4, 8);
  scene.add(sun);

  const loader = new THREE.TextureLoader();
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(RADIUS, 96, 96),
    new THREE.MeshPhongMaterial({
      map: loader.load("assets/earth-night.jpg"),
      bumpMap: loader.load("assets/earth-topology.png"),
      bumpScale: 0.06,
      specular: new THREE.Color(0x1d3a52),
      shininess: 8,
    }),
  );
  scene.add(globe);

  // Thin graticule every 30° so coordinates read as a plotting board.
  const graticule = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.14 });
  for (let lat = -60; lat <= 60; lat += 30) graticule.add(circle((lon) => latLonToXYZ(lat, lon, RADIUS * 1.002), lineMat));
  for (let lon = -180; lon < 180; lon += 30) graticule.add(circle((t) => latLonToXYZ(t / 2, lon, RADIUS * 1.002), lineMat));
  globe.add(graticule);

  // Markers are children of the globe so they rotate with it.
  const markers = new THREE.Group();
  globe.add(markers);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 7.5;
  controls.maxDistance = 24;

  let spinPausedUntil = 0;
  controls.addEventListener("start", () => {
    spinPausedUntil = Infinity;
  });
  controls.addEventListener("end", () => {
    spinPausedUntil = performance.now() + 8000;
  });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let hovered = null;

  function pick(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const markerHit = raycaster.intersectObjects(markers.children, false)[0];
    const globeHit = raycaster.intersectObject(globe, false)[0];
    return { marker: markerHit?.object.userData.conflict ?? null, point: globeHit?.point ?? null };
  }

  renderer.domElement.addEventListener("pointermove", (event) => {
    const { marker, point } = pick(event);
    if (point) {
      const local = globe.worldToLocal(point.clone());
      onPointer?.(xyzToLatLon(local));
    } else {
      onPointer?.(null);
    }
    if (marker !== hovered) {
      hovered = marker;
      renderer.domElement.style.cursor = marker ? "pointer" : "";
    }
    onMarkerHover?.(marker, event);
  });
  renderer.domElement.addEventListener("pointerleave", () => {
    onPointer?.(null);
    onMarkerHover?.(null);
  });
  renderer.domElement.addEventListener("click", (event) => {
    const { marker } = pick(event);
    if (marker) onMarkerClick?.(marker);
  });

  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Narrow boxes (phones) need a farther camera to fit the whole sphere.
    camera.position.setLength(camera.aspect < 1.2 ? 17 / camera.aspect : 16);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  let target = null;
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = clock.getDelta();
    if (target !== null) {
      // Ease towards the requested rotation along the shortest path.
      const diff = Math.atan2(Math.sin(target - globe.rotation.y), Math.cos(target - globe.rotation.y));
      globe.rotation.y += diff * Math.min(1, dt * 3);
      if (Math.abs(diff) < 0.002) target = null;
    } else if (!reducedMotion.matches && performance.now() > spinPausedUntil) {
      globe.rotation.y += dt * 0.02;
    }
    const pulse = 1 + Math.sin(performance.now() / 400) * 0.18;
    for (const m of markers.children) {
      if (m.userData.conflict.severity === "critica" && !reducedMotion.matches) m.scale.setScalar(pulse);
    }
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    setConflicts(conflicts) {
      for (const m of [...markers.children]) {
        markers.remove(m);
        m.geometry.dispose();
        m.material.dispose();
      }
      for (const conflict of conflicts) {
        const size = conflict.severity === "critica" ? 0.12 : conflict.severity === "alta" ? 0.1 : 0.08;
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(size, 16, 16),
          new THREE.MeshBasicMaterial({ color: SEVERITY_COLORS[conflict.severity] ?? 0xffffff }),
        );
        const p = latLonToXYZ(conflict.lat, conflict.lon, RADIUS * 1.02);
        mesh.position.set(p.x, p.y, p.z);
        mesh.userData.conflict = conflict;
        markers.add(mesh);
      }
    },
    focus(lat, lon) {
      const p = latLonToXYZ(lat, lon, RADIUS);
      // Rotate the globe so the point faces the camera's default side (+z).
      target = -Math.atan2(p.x, p.z);
      spinPausedUntil = performance.now() + 20000;
    },
  };
}

function circle(pointAt, material) {
  const pts = [];
  for (let i = 0; i <= 120; i++) {
    const p = pointAt(-180 + i * 3);
    pts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material);
}
