// Shared helpers for every QuickER screen.
const BLR = [12.9716, 77.5946];
const HIGHWAY_VIEW = [[12.95, 77.50], [12.28, 76.62]];
let S = null; // latest server snapshot

async function api(path, body) {
  const opts = body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || `Request failed (${r.status})`);
  return data;
}

function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.style.display = "block";
  clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = "none"), 3500);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function header(active) {
  const links = [["/", "Overview"], ["/user", "🆘 User"], ["/responder", "🩺 Good Samaritan"], ["/ambulance", "🚑 Ambulance"],
                 ["/hospital", "🏥 Hospital"], ["/police", "🚓 Police"], ["/audit", "🔐 Access log"]];
  document.body.insertAdjacentHTML("afterbegin", `
    <header>
      <div class="brand">QuickER</div>
      <nav>${links.map(([h, t]) => `<a href="${h}" class="${h === active ? "active" : ""}">${t}</a>`).join("")}</nav>
      <div class="clock" id="clock">Demo clock: 0 min</div>
    </header>
    <div class="banner">Prototype · Bengaluru + Bengaluru–Mysuru Expressway (approximate path) · all hospitals, ambulances, responders and patients are mock data · 1 real second = 20 simulated seconds · distances are straight-line × 1.35 (no maps API yet)</div>`);
}

// ---------- geometry (mirrors app/geo.py) ----------
function haversineKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function centre() { return { lat: S.city_center[0], lng: S.city_center[1] }; }
function inCity(p) { return haversineKm(p, centre()) <= S.city_radius_km; }
function etaMin(a, b) {
  const d = haversineKm(a, b) * S.road_factor, city = S.speed_kmh, hwy = S.highway_speed_kmh;
  const ai = inCity(a), bi = inCity(b);
  if (ai && bi) return d / city * 60;
  let ck = 0;
  for (const [p, inside] of [[a, ai], [b, bi]]) if (inside) ck += Math.max(0, S.city_radius_km - haversineKm(p, centre())) * S.road_factor;
  ck = Math.min(ck, d);
  return (ck / city + (d - ck) / hwy) * 60;
}

// ---------- map ----------
const icons = {
  amb: L.divIcon({ className: "emoji-icon", html: "🚑", iconSize: [24, 24] }),
  nhai: L.divIcon({ className: "emoji-icon nhai", html: "🚑", iconSize: [24, 24] }),
  scene: L.divIcon({ className: "emoji-icon", html: "⚠️", iconSize: [24, 24] }),
  patrol: L.divIcon({ className: "emoji-icon", html: "🚓", iconSize: [24, 24] }),
  resp: L.divIcon({ className: "emoji-icon", html: "🩺", iconSize: [24, 24] }),
  me: L.divIcon({ className: "emoji-icon", html: "📍", iconSize: [24, 24] }),
};

function makeMap(id, view = "city") {
  const m = L.map(id);
  if (view === "highway") m.fitBounds(HIGHWAY_VIEW); else m.setView(BLR, 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: "© OpenStreetMap contributors",
  }).addTo(m);
  m._layer = L.layerGroup().addTo(m);
  const ctl = L.control({ position: "topright" });
  ctl.onAdd = () => {
    const d = L.DomUtil.create("div", "viewbtns");
    d.innerHTML = `<button class="secondary small" data-v="city">Bengaluru</button><button class="secondary small" data-v="hw">Expressway</button>`;
    L.DomEvent.disableClickPropagation(d);
    d.querySelector('[data-v="city"]').onclick = () => m.setView(BLR, 12);
    d.querySelector('[data-v="hw"]').onclick = () => m.fitBounds(HIGHWAY_VIEW);
    return d;
  };
  ctl.addTo(m);
  return m;
}

function drawCorridor(map) {
  if (map._corridor || !S) return;
  map._corridor = L.polyline(S.corridor.path, { color: "#1d4ed8", weight: 6, opacity: .35 })
    .bindTooltip(esc(S.corridor.name)).addTo(map);
}

function hospitalColor(h) {
  if (h.doctor_now === false) return "#6b7280";
  if (h.beds_general === 0 && h.beds_icu === 0) return "#d7263d";
  if (h.beds_icu === 0 || h.beds_general <= 1) return "#d97706";
  return "#15803d";
}

// Persistent markers updated in place so tooltips don't flicker.
function syncMarker(map, store, id, latlng, makeFn, tip) {
  map[store] = map[store] || {};
  let mk = map[store][id];
  if (!mk) mk = map[store][id] = makeFn().bindTooltip(tip).addTo(map);
  mk.setLatLng(latlng);
  mk.setTooltipContent(tip);
  return mk;
}

function drawHospitals(map, onClick) {
  drawCorridor(map);
  for (const h of S.hospitals) {
    const tip = `<b>${esc(h.name)}</b> <i>(${esc(h.tier)})</i><br>Beds ${h.beds_general} · ICU ${h.beds_icu}<br>${h.capabilities.join(", ")}${h.designated ? "<br>✔ cashless scheme" : ""}${h.doctor_now === false ? "<br>⚠ no doctor on duty now" : ""}`;
    const isNew = !(map._h && map._h[h.id]);
    const mk = syncMarker(map, "_h", h.id, [h.lat, h.lng],
      () => L.circleMarker([h.lat, h.lng], { radius: h.tier === "PHC" || h.tier === "CHC" ? 7 : 9, color: "#fff", weight: 2, fillOpacity: 1 }), tip);
    mk.setStyle({ fillColor: hospitalColor(h) });
    if (isNew && onClick) mk.on("click", () => onClick(S.hospitals.find(x => x.id === h.id)));
  }
}

function drawAmbulances(map) {
  for (const a of S.ambulances) {
    const tip = `<b>${esc(a.id)}</b> (${a.type}, ${esc(a.operator)})<br>${esc(a.crew)}<br>${a.status.replace("_", " ")}`;
    syncMarker(map, "_a", a.id, [a.lat, a.lng], () => L.marker([a.lat, a.lng], { icon: a.operator.startsWith("NHAI") ? icons.nhai : icons.amb }), tip);
  }
}

function drawPatrols(map) {
  for (const p of S.patrols) {
    syncMarker(map, "_p", p.id, [p.lat, p.lng], () => L.marker([p.lat, p.lng], { icon: icons.patrol }),
      `<b>${esc(p.id)}</b> NHAI highway patrol<br>${p.status.replace("_", " ")}`);
  }
}

function drawResponders(map) {
  for (const r of S.responders) {
    const tip = `<b>${esc(r.name)}</b> ✓ verified<br>${esc(r.role)}<br>${r.on_duty ? r.status.replace("_", " ") : "off duty"}${r.mode === "travelling" ? "<br>driving on the expressway" : ""}`;
    const mk = syncMarker(map, "_r", r.id, [r.lat, r.lng], () => L.marker([r.lat, r.lng], { icon: icons.resp }), tip);
    mk.setOpacity(r.on_duty ? 1 : 0.35);
  }
}

function drawAll(map, onHospitalClick) {
  drawHospitals(map, onHospitalClick); drawAmbulances(map); drawPatrols(map); drawResponders(map);
}

function sevBadge(sev) { return sev ? `<span class="badge sev-${sev}">${sev}</span>` : ""; }
function zoneBadge(c) { return c.zone === "highway" ? '<span class="badge blue">expressway</span>' : ""; }

const STATUS_TEXT = {
  to_scene: "Going to scene", at_scene: "At scene", to_hospital: "Going to hospital", at_hospital: "Handed over", cancelled: "Cancelled",
};

function startPolling(render, ms = 1000) {
  const loop = async () => {
    try {
      S = await api("/api/state");
      const c = document.getElementById("clock");
      if (c) c.textContent = `Demo clock: ${S.sim_min.toFixed(0)} min`;
      render();
    } catch (e) { console.error(e); }
  };
  loop();
  setInterval(loop, ms);
}
