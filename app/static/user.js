header("/user");
const map = makeMap("map");
const pinLayer = L.layerGroup().addTo(map);
let loc = null;
let myCase = null;
try { myCase = sessionStorage.getItem("quicker_case"); } catch (e) { /* storage may be blocked */ }
const pick = { who: "me", what: "crash", conscious: "unknown", bleeding: "no", vehicle: "BLS", direction: "1" };

// ---------- chips ----------
document.querySelectorAll(".chips[data-group] .chip").forEach(b => b.setAttribute("aria-pressed", b.classList.contains("on")));
document.querySelectorAll(".chips[data-group]").forEach(g => {
  g.addEventListener("click", e => {
    const b = e.target.closest(".chip"); if (!b) return;
    g.querySelectorAll(".chip").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    g.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", x === b));
    pick[g.dataset.group] = b.dataset.v;
    renderFare();
  });
});

// ---------- location ----------
function setLoc(lat, lng, label) {
  loc = { lat, lng, label };
  pinLayer.clearLayers();
  L.marker([lat, lng], { icon: icons.me }).addTo(pinLayer);
  document.getElementById("locText").textContent = `${label || "Picked"}: ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const nearHwy = S && !inCity(loc) && minDistToCorridor(loc) < 3;
  document.getElementById("dirBox").hidden = !nearHwy;
  renderFare();
}
function minDistToCorridor(p) { return Math.min(...S.corridor.path.map(([a, b]) => haversineKm(p, { lat: a, lng: b }))); }
map.on("click", e => setLoc(e.latlng.lat, e.latlng.lng, "Picked on map"));
document.getElementById("demoCity").onclick = () => { setLoc(12.9110, 77.6470, "HSR Layout"); map.setView([12.9110, 77.6470], 13); };
document.getElementById("demoHwy").onclick = () => { setLoc(12.5796, 77.0331, "Expressway near Maddur"); map.setView([12.5796, 77.0331], 11); };
document.getElementById("gps").onclick = () => {
  if (!navigator.geolocation) return toast("GPS not available in this browser. Use a demo location or tap the map.", true);
  navigator.geolocation.getCurrentPosition(p => { setLoc(p.coords.latitude, p.coords.longitude, "Your GPS"); map.setView([p.coords.latitude, p.coords.longitude], 13); },
    () => toast("Couldn't get GPS. Use a demo location or tap the map.", true));
};

// ---------- tabs ----------
const tabSos = document.getElementById("tabSos"), tabBook = document.getElementById("tabBook");
function showTab(sos) {
  document.getElementById("sosCard").hidden = !sos;
  document.getElementById("bookCard").hidden = sos;
  tabSos.setAttribute("aria-selected", sos);
  tabBook.setAttribute("aria-selected", !sos);
}
tabSos.onclick = () => showTab(true);
tabBook.onclick = () => showTab(false);

// ---------- SOS: hold to send (mouse, touch, pen or keyboard) ----------
const sosBtn = document.getElementById("sosBtn"), ring = document.getElementById("sosRing"), hint = document.getElementById("sosHint");
let holdTimer = null, sending = false;

function needLocation() {
  toast("First tell us where you are (step 1)", true);
  document.getElementById("locText").textContent = "Needed before SOS: pick your location here or tap the map.";
  document.getElementById("locCard").scrollIntoView({ block: "center" });
  document.getElementById("gps").focus({ preventScroll: true });
}
function startHold() {
  if (holdTimer || sending) return;
  if (!loc) return needLocation();
  ring.classList.add("holding"); sosBtn.classList.add("holding"); hint.textContent = "Keep holding";
  holdTimer = setTimeout(sendSos, 2000);
}
function stopHold() {
  clearTimeout(holdTimer); holdTimer = null;
  ring.classList.remove("holding"); sosBtn.classList.remove("holding"); hint.textContent = "Hold 2 sec";
}
sosBtn.addEventListener("pointerdown", e => { if (e.button === 0) startHold(); });
["pointerup", "pointerleave", "pointercancel", "blur"].forEach(ev => sosBtn.addEventListener(ev, stopHold));
sosBtn.addEventListener("keydown", e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!e.repeat) startHold(); } });
sosBtn.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); stopHold(); } });
sosBtn.addEventListener("contextmenu", e => e.preventDefault());

async function sendSos() {
  stopHold();
  sending = true;
  await busy(sosBtn, async () => {
    const c = await api("/api/sos", { lat: loc.lat, lng: loc.lng, who: pick.who, what: pick.what, conscious: pick.conscious,
      bleeding: pick.bleeding, anonymous: document.getElementById("anon").checked, direction: +pick.direction, label: loc.label || "" });
    remember(c.id);
    if (navigator.vibrate) navigator.vibrate(200);
    toast(`SOS sent. ${c.ambulance_id} is coming.`);
    S = await api("/api/state");
    renderTrack();
    const card = document.getElementById("trackCard");
    card.scrollIntoView({ block: "start" });
    card.focus({ preventScroll: true });
  });
  sending = false;
}

// ---------- booking ----------
function renderFare() {
  if (!S) return;
  const el = document.getElementById("fare");
  const h = S.hospitals.find(x => x.id === document.getElementById("dest").value);
  if (!loc || !h) { el.textContent = "Pick your location and destination."; return; }
  const km = haversineKm(loc, h) * S.road_factor, f = S.fare[pick.vehicle];
  const amt = Math.round((f.base + f.per_km * km) / 10) * 10;
  el.innerHTML = `<div class="big">~₹${amt}</div><div class="muted">${pick.vehicle} · ${km.toFixed(1)} km · ₹${f.base} base + ₹${f.per_km}/km (shown upfront, no surprises)</div>`;
}
document.getElementById("dest").onchange = renderFare;
document.getElementById("bookBtn").onclick = e => {
  if (!loc) return needLocation();
  busy(e.currentTarget, async () => {
    const c = await api("/api/book", { lat: loc.lat, lng: loc.lng, vehicle: pick.vehicle, hospital_id: document.getElementById("dest").value, label: loc.label || "" });
    remember(c.id); toast(`Booked: ${c.ambulance_id}`);
  });
};

function remember(id) { myCase = id; try { sessionStorage.setItem("quicker_case", id); } catch (e) { /* ignore */ } }
async function cancelCase() {
  if (!window.confirm("Cancel this request? Use this only for a false alarm.")) return;
  try { await api(`/api/cases/${myCase}/cancel`, {}); toast("Cancelled. Thank you for telling us."); } catch (e) { fail(e); }
}

const TIPS = {
  "Road crash": ["Switch on hazard lights; stay off the carriageway.", "Don't move the person unless there's fire or traffic danger.", "Press firmly on any bleeding with a cloth.", "Keep the head and neck still."],
  "Chest pain / collapse": ["Keep them seated and calm; loosen tight clothing.", "If not breathing: push hard and fast in the centre of the chest.", "A doctor nearby may be on the way."],
  "Burns": ["Cool the burn under running water for 20 minutes.", "Remove rings/watches; don't pop blisters.", "Cover loosely with cling film or a clean cloth."],
  "Fall / possible fracture": ["Don't try to straighten the limb.", "Support it in the position found.", "Keep them warm."],
  "Other emergency": ["Stay with the person and keep your phone on.", "Unlock the door / wave down the ambulance."],
};

// ---------- tracking ----------
function renderTrack() {
  const card = document.getElementById("trackCard");
  let c = myCase ? S.cases.find(x => x.id === myCase) : null;
  if (!c) { card.hidden = true; return; }
  card.hidden = false;
  const a = S.ambulances.find(x => x.id === c.ambulance_id);
  const order = ["to_scene", "at_scene", "to_hospital", "at_hospital"];
  const idx = order.indexOf(c.status);
  const labels = ["On the way", "Arrived", "To hospital", "Reached"];
  let eta = "";
  if (c.status === "to_scene") eta = `Arriving in ~${etaMin(a, c).toFixed(0)} min`;
  if (c.status === "to_hospital") { const h = S.hospitals.find(x => x.id === c.hospital_id); eta = `~${etaMin(a, h).toFixed(0)} min to ${esc(h.name)}`; }
  const acc = c.responder_alerts.find(x => x.status === "accepted" && x.kind === "scene");
  const r = acc && S.responders.find(x => x.id === acc.responder_id);
  const pending = c.responder_alerts.filter(x => x.status === "pending" && x.kind === "scene").length;
  const patrol = c.patrol_id && S.patrols.find(x => x.id === c.patrol_id);
  const what = c.triage ? c.triage.what : null;
  // Screen readers hear the stage changes only, not the countdown every second.
  setHTML("trackStatus", c.status === "cancelled" ? "Request cancelled" : `${esc(a.id)}: ${labels[Math.max(idx, 0)]}${r ? `. Verified responder ${esc(r.name)} accepted` : ""}`);
  setHTML("track", `
    ${c.status === "cancelled" ? '<div class="badge">Cancelled</div>' : `
    <ol class="steps">${labels.map((l, i) => `<li class="${i <= idx ? "done" : ""}" ${i === idx ? 'aria-current="step"' : ""}>${l}</li>`).join("")}</ol>
    <div class="row"><b>${labels[Math.max(idx, 0)]}</b> ${sevBadge(c.severity)} ${zoneBadge(c)}</div>
    <div class="big" style="margin:6px 0;font-size:22px">${eta}</div>`}
    <div class="row"><b>${esc(a.id)}</b><span class="muted">${a.type} · ${esc(a.operator)} · ${esc(a.crew)}</span></div>
    ${r ? `<div class="option" style="margin-top:8px">${ic("steth")} <b>${esc(r.name)}</b> <span class="badge green">Verified</span><br>
         <span class="muted">${esc(r.role)} · ${r.status === "at_scene" ? "is with you now" : r.status === "to_scene" ? `coming, ~${etaMin(r, c).toFixed(0)} min` : "has handed over to the crew"}</span></div>`
       : pending ? `<div class="line muted">${ic("steth")}Asking ${pending} verified doctor(s)/nurse(s) nearby to come…</div>` : ""}
    ${patrol ? `<div class="line muted">${ic("shield")}Highway patrol ${patrol.status === "at_scene" ? "is protecting the scene" : "is on the way to block the lane"}</div>` : ""}
    ${c.hospital_id ? `<div class="line muted">${ic("hospital")}<span>Going to <b>${esc(S.hospitals.find(h => h.id === c.hospital_id).name)}</b> (they know you're coming)</span></div>` : ""}
    ${c.patient_registered && c.source === "sos" ? `<div class="line muted">${ic("check")}Your emergency contact was notified.</div>` : ""}
    ${c.fare ? `<div class="line muted">Fare ~₹${c.fare.amount} (${c.fare.vehicle})</div>` : ""}
    ${what && c.status === "to_scene" ? `<details open style="margin-top:8px"><summary>While you wait</summary><ul class="tips">${(TIPS[what] || []).map(t => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}
    ${c.status === "to_scene" ? '<button class="secondary small" style="margin-top:8px" onclick="cancelCase()">Cancel: false alarm</button>' : ""}`);
}

let destFilled = false;
function render() {
  document.getElementById("uname").textContent = S.user.name;
  document.getElementById("uqr").textContent = `Medical ID ${S.user.qr} linked`;
  document.getElementById("ufalse").textContent = `False alarms on this account: ${S.user.false_alarms}`;
  if (!destFilled) {
    document.getElementById("dest").innerHTML = S.hospitals.map(h => `<option value="${h.id}">${esc(h.name)} (${esc(h.area)})</option>`).join("");
    destFilled = true; renderFare();
  }
  renderTrack();
  map._layer.clearLayers();
  drawAll(map);
  const c = myCase && S.cases.find(x => x.id === myCase);
  if (c && c.status !== "cancelled" && c.status !== "at_hospital") {
    L.marker([c.lat, c.lng], { icon: icons.scene }).addTo(map._layer);
    const a = S.ambulances.find(x => x.id === c.ambulance_id);
    const to = c.status === "to_hospital" ? S.hospitals.find(h => h.id === c.hospital_id) : c;
    L.polyline([[a.lat, a.lng], [to.lat, to.lng]], { color: "#d7263d", dashArray: "6 6" }).addTo(map._layer);
  }
}
startPolling(render);
