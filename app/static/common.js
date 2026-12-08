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

// Simple line icons (drawn inline so the app works offline; no emoji, same look on every device).
const ICONS = {
  ambulance: '<path d="M2 17V7a1 1 0 0 1 1-1h11v11M14 10h4l4 4v3h-2M2 17h3M10 17h5"/><circle cx="7.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/><path d="M8 8.5v5M5.5 11h5"/>',
  hospital: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 7v6M9 10h6M10 21v-4h4v4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  steth: '<path d="M6 3v6a4 4 0 0 0 8 0V3M10 13v2a5 5 0 0 0 10 0v-2"/><circle cx="20" cy="11" r="2"/>',
  siren: '<path d="M7 18v-6a5 5 0 0 1 10 0v6M5 21h14M5 18h14M12 2v2M4 5l1.5 1.5M20 5l-1.5 1.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  alert: '<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>',
  pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  home: '<path d="M3 11l9-8 9 8M5 10v11h14V10"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M9 14l-2 8 5-3 5 3-2-8"/>',
};
function ic(name) { return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ""}</svg>`; }
function empty(text, icon = "check") { return `<div class="empty">${ic(icon)}<span>${text}</span></div>`; }

function toast(msg, isError = false) {
  const t = document.querySelector(".toast");
  if (!t) return;
  t.textContent = msg;
  t.className = "toast show" + (isError ? " error" : "");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), isError ? 5000 : 3500);
}
function fail(e) { toast(e.message, true); }

// Disable a button while its request runs, so a double tap can't send twice.
async function busy(btn, fn) {
  if (btn.getAttribute("aria-busy") === "true") return;
  const was = btn.disabled;
  btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  try { await fn(); } catch (e) { fail(e); }
  finally { btn.removeAttribute("aria-busy"); btn.disabled = was; }
}

// Screens refresh every second: only touch the page when something changed,
// and give keyboard focus back to the same control afterwards.
function setHTML(target, html) {
  const el = typeof target === "string" ? document.getElementById(target) : target;
  if (el._html === html) return;
  el._html = html;
  const f = el.contains(document.activeElement) ? document.activeElement : null;
  const tag = f && f.tagName, action = f && f.getAttribute("onclick"), text = f && f.textContent;
  const openDetails = [...el.querySelectorAll("details")].map(d => d.open);
  el.innerHTML = html;
  el.querySelectorAll("details").forEach((d, i) => { if (i < openDetails.length) d.open = openDetails[i]; });
  if (f) {
    const again = [...el.querySelectorAll(tag)].find(x => action ? x.getAttribute("onclick") === action : x.textContent === text);
    if (again) again.focus({ preventScroll: true });
  }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function header(active) {
  const links = [["/", "Overview", "home"], ["/user", "SOS", "siren"], ["/responder", "Good Samaritan", "steth"], ["/ambulance", "Ambulance", "ambulance"],
                 ["/hospital", "Hospital", "hospital"], ["/police", "Police", "shield"], ["/audit", "Access log", "lock"]];
  document.body.insertAdjacentHTML("afterbegin", `
    <a class="skip" href="#main">Skip to content</a>
    <header>
      <a class="brand" href="/"><span class="mark">${ic("siren")}</span><span>Quick<b>ER</b></span></a>
      <nav aria-label="Screens">${links.map(([h, t, i]) => `<a href="${h}" ${h === active ? 'class="active" aria-current="page"' : ""}>${ic(i)}${t}</a>`).join("")}</nav>
      <div class="clock">${ic("clock")}<span id="clock">Demo clock: 0 min</span></div>
    </header>
    <details class="banner">
      <summary><b>Prototype: all data is mock.</b> Not for real emergencies. In a real emergency call 112.</summary>
      <p>Bengaluru + Bengaluru–Mysuru Expressway (approximate path). All hospitals, ambulances, responders and patients are invented. 1 real second = 20 simulated seconds. Distances are straight line × 1.35 (no maps API yet).</p>
    </details>
    <div class="offline" id="offline" role="alert" hidden>Can't reach the server. Numbers on screen may be old. Retrying…</div>`);
  document.body.insertAdjacentHTML("beforeend", '<div class="toast" role="status" aria-live="polite"></div>');
  const nav = document.querySelector("header nav"), here = nav.querySelector(".active");
  if (here) nav.scrollLeft = here.offsetLeft - nav.offsetLeft - 40;
  document.querySelectorAll("i[data-ic]").forEach(i => { i.outerHTML = ic(i.dataset.ic); });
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
function pinIcon(cls, glyph, size = 28) {
  return L.divIcon({ className: "", html: `<span class="pin ${cls}">${glyph}</span>`, iconSize: [size, size] });
}
const icons = {
  amb: pinIcon("amb", ic("ambulance")),
  nhai: pinIcon("nhai", ic("ambulance")),
  scene: pinIcon("scene", ic("alert"), 32),
  patrol: pinIcon("patrol", ic("shield")),
  resp: pinIcon("resp", ic("steth"), 26),
  me: pinIcon("me", ic("pin"), 32),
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

function hospitalState(h) {
  if (h.doctor_now === false) return ["nodoc", "–", "no doctor on duty now"];
  if (h.beds_general === 0 && h.beds_icu === 0) return ["full", "×", "no free beds"];
  if (h.beds_icu === 0 || h.beds_general <= 1) return ["low", "!", "beds low"];
  return ["free", "H", "beds free"];
}

// Persistent markers updated in place so tooltips don't flicker.
function syncMarker(map, store, id, latlng, makeFn, tip) {
  map[store] = map[store] || {};
  let mk = map[store][id];
  if (!mk) mk = map[store][id] = makeFn().setLatLng(latlng).bindTooltip(tip).addTo(map);
  mk.setLatLng(latlng);
  mk.setTooltipContent(tip);
  return mk;
}

function drawHospitals(map, onClick) {
  drawCorridor(map);
  for (const h of S.hospitals) {
    const [cls, glyph, word] = hospitalState(h);
    const tip = `<b>${esc(h.name)}</b> <i>(${esc(h.tier)})</i><br>${word}: ${h.beds_general} general · ${h.beds_icu} ICU<br>${h.capabilities.join(", ")}${h.designated ? "<br>cashless scheme" : ""}`;
    const isNew = !(map._h && map._h[h.id]);
    const size = h.tier === "PHC" || h.tier === "CHC" ? 20 : 24;
    const mk = syncMarker(map, "_h", h.id, [h.lat, h.lng],
      () => L.marker([h.lat, h.lng], { zIndexOffset: -500, alt: h.name }), tip);
    if (mk._cls !== cls) { mk._cls = cls; mk.setIcon(pinIcon(`hosp ${cls}`, glyph, size)); }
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
    const tip = `<b>${esc(r.name)}</b> (verified)<br>${esc(r.role)}<br>${r.on_duty ? r.status.replace("_", " ") : "off duty"}${r.mode === "travelling" ? "<br>driving on the expressway" : ""}`;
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
      const off = document.getElementById("offline");
      if (off) off.hidden = true;
      const c = document.getElementById("clock");
      if (c) c.textContent = `Demo clock: ${S.sim_min.toFixed(0)} min`;
      render();
    } catch (e) {
      console.error(e);
      const off = document.getElementById("offline");
      if (off) off.hidden = false;
    }
  };
  loop();
  setInterval(loop, ms);
}
