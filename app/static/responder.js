header("/responder");
const map = makeMap("map");
let rid = new URLSearchParams(location.search).get("r") || "R01";
let lastMissionKey = "", lastAlertKey = "", seenAlerts = new Set(), firstRender = true;

document.getElementById("who").onchange = e => {
  rid = e.target.value; lastMissionKey = ""; lastAlertKey = ""; seenAlerts = new Set(); firstRender = true;
  history.replaceState(null, "", `?r=${rid}`); render();
};

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach(t => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.15, ctx.currentTime + t); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15);
    });
  } catch (e) { /* audio blocked until the user clicks */ }
}

async function duty(on) { try { await api(`/api/responders/${rid}/duty`, { on_duty: on }); } catch (e) { fail(e); } }
async function accept(cid) { try { await api(`/api/responders/${rid}/accept/${cid}`, {}); toast("Accepted. Drive safely."); lastAlertKey = ""; } catch (e) { fail(e); lastAlertKey = ""; } }
async function decline(cid) { try { await api(`/api/responders/${rid}/decline/${cid}`, {}); lastAlertKey = ""; } catch (e) { fail(e); } }
async function handover() { try { await api(`/api/responders/${rid}/handover`, {}); toast("Handed over. Thank you!"); } catch (e) { fail(e); } }
async function sendReport(btn) {
  btn.disabled = true;
  const checklist = [...document.querySelectorAll("#missionForm input[type=checkbox]:checked")].map(x => x.value);
  const vitals = {};
  ["pulse", "resp", "avpu", "bleed"].forEach(k => { const v = document.getElementById("v_" + k).value; if (v) vitals[k] = v; });
  try {
    await api(`/api/responders/${rid}/report`, { checklist, vitals, notes: document.getElementById("v_notes").value });
    toast("Report sent to ambulance crew and hospital");
  } catch (e) { fail(e); }
  btn.disabled = false;
}

function me() { return S.responders.find(r => r.id === rid); }

function renderProfile() {
  const sel = document.getElementById("who");
  const html = S.responders.map(r => `<option value="${r.id}" ${r.id === rid ? "selected" : ""}>${esc(r.name)} · ${r.mode === "travelling" ? "driving on expressway" : "Bengaluru/Maddur"}</option>`).join("");
  setHTML(sel, html);
  sel.value = rid;
  const r = me();
  setHTML("profile", `
    <div class="row"><b>${esc(r.name)}</b><span class="badge green">${ic("check")}${esc(r.reg)}</span></div>
    <div class="muted">${esc(r.role)} · registration checked against the national register (mock)</div>
    <div class="row" style="margin-top:6px">${r.kit.length ? r.kit.map(k => `<span class="badge blue">${esc(k)}</span>`).join(" ") : '<span class="muted">No kit listed</span>'}</div>
    <div class="row" style="margin-top:10px">
      <span class="badge ${r.on_duty ? "green" : ""}">${r.on_duty ? "ON DUTY: you can get alarms" : "OFF DUTY: no alarms"}</span>
      <button class="small ${r.on_duty ? "secondary" : ""}" onclick="duty(${!r.on_duty})">${r.on_duty ? "Go off duty" : "Go on duty"}</button>
    </div>
    ${r.mode === "travelling" ? `<div class="muted" style="margin-top:6px">Driving towards ${r.dir > 0 ? "Mysuru" : "Bengaluru"} on the expressway (km ${r.s_km.toFixed(0)})</div>` : ""}`);
}

function myAlerts() {
  const out = [];
  for (const c of S.cases) for (const a of c.responder_alerts) if (a.responder_id === rid && a.status === "pending") out.push([c, a]);
  return out;
}

function renderAlerts() {
  const list = myAlerts();
  for (const [c, a] of list) {
    const k = c.id + a.kind;
    if (!seenAlerts.has(k)) { seenAlerts.add(k); if (!firstRender) { beep(); toast(`Emergency nearby: ${c.id}`); } }
  }
  firstRender = false;
  const key = JSON.stringify(list.map(([c, a]) => [c.id, a.kind, c.status]));
  if (key === lastAlertKey) return;
  lastAlertKey = key;
  document.getElementById("alerts").innerHTML = list.map(([c, a]) => {
    const amb = S.ambulances.find(x => x.id === c.ambulance_id);
    const target = a.kind === "scene" ? c : S.hospitals.find(h => h.id === c.hospital_id);
    const what = c.triage ? c.triage.what : (S.case_types[c.case_type] || "Emergency");
    return `<div class="card alarm" role="alert">
      <h2>${ic("siren")}${a.kind === "scene" ? "Emergency near you" : "Help receive a patient"}</h2>
      <div class="row"><b>${esc(what)}</b>${sevBadge(c.severity)}${zoneBadge(c)}</div>
      <div class="muted">${esc(c.label)}${c.triage ? ` · awake: ${esc(c.triage.conscious)} · heavy bleeding: ${esc(c.triage.bleeding)}` : ""}</div>
      ${a.kind === "facility" ? `<div class="muted">At <b>${esc(target.name)}</b> (${esc(target.tier)}): small centre, patient arriving by ambulance.</div>` : ""}
      <div class="grid2" style="margin-top:8px">
        <div><div class="big">~${a.eta_min.toFixed(0)} min</div><div class="muted">you (${esc(a.route_note)})</div></div>
        <div><div class="big">~${etaMin(amb, target).toFixed(0)} min</div><div class="muted">ambulance ${esc(amb.id)}</div></div>
      </div>
      <div class="row" style="margin-top:8px"><button onclick="accept('${c.id}')">Accept: I'm going</button><button class="secondary" onclick="decline('${c.id}')">Can't go</button></div>
      <div class="muted" style="margin-top:6px">First to accept gets it; others are told it's covered.</div>
    </div>`;
  }).join("");
}

function renderMission() {
  const r = me(), card = document.getElementById("missionCard");
  if (!r.mission) { card.hidden = true; lastMissionKey = ""; return; }
  card.hidden = false;
  const c = S.cases.find(x => x.id === r.mission.case_id);
  const amb = S.ambulances.find(x => x.id === c.ambulance_id);
  const target = r.mission.kind === "scene" ? c : S.hospitals.find(h => h.id === c.hospital_id);
  const there = r.status === "at_scene" || r.status === "at_facility";
  setHTML("missionHead", `
    <div class="row"><b>${c.id} · ${esc(c.triage ? c.triage.what : S.case_types[c.case_type] || "Emergency")}</b>${sevBadge(c.severity)}${zoneBadge(c)}</div>
    <div class="muted">${r.mission.kind === "scene" ? esc(c.label) : `Receive at ${esc(target.name)}`}</div>
    <div class="grid2" style="margin-top:8px">
      <div><div class="big">${there ? "There" : `~${etaMin(r, target).toFixed(0)} min`}</div><div class="muted">you</div></div>
      <div><div class="big">${c.status === "to_scene" ? `~${etaMin(amb, c).toFixed(0)} min` : esc(STATUS_TEXT[c.status])}</div><div class="muted">ambulance ${esc(amb.id)}</div></div>
    </div>
    ${c.patient_registered ? `<div class="line muted">${ic("lock")}Patient has a medical ID; the hospital can open it (logged).</div>` : ""}`);
  const key = c.id + r.mission.kind + there;
  if (key === lastMissionKey) return;
  lastMissionKey = key;
  const hw = c.zone === "highway";
  const items = r.mission.kind === "scene" ? [
    hw ? "Parked 50 m ahead of the crash, hazard lights on" : "Scene is safe to approach",
    "Airway open, breathing checked", "Heavy bleeding controlled (pressure / tourniquet)",
    "Neck kept still", "Recovery position if unconscious and breathing", "Crowd moved back",
  ] : ["Met the facility staff", "Trauma bay / bed ready", "Oxygen and IV line ready", "Blood group test ready"];
  document.getElementById("missionForm").innerHTML = `
    ${there ? "" : '<div class="muted" style="margin:8px 0">Drive safely. The checklist opens when you arrive.</div>'}
    <fieldset ${there ? "" : "disabled"}>
      <legend class="label">Checklist</legend>
      ${items.map(i => `<label class="check"><input type="checkbox" value="${esc(i)}"> ${esc(i)}</label>`).join("")}
      <div class="grid2">
        <div><label for="v_pulse">Pulse /min</label><input id="v_pulse" inputmode="numeric" placeholder="e.g. 110"></div>
        <div><label for="v_resp">Breaths /min</label><input id="v_resp" inputmode="numeric" placeholder="e.g. 22"></div>
        <div><label for="v_avpu">Responsiveness (AVPU)</label><select id="v_avpu"><option value="">–</option><option>Alert</option><option>Voice</option><option>Pain</option><option>Unresponsive</option></select></div>
        <div><label for="v_bleed">Bleeding</label><select id="v_bleed"><option value="">–</option><option>None</option><option>Controlled</option><option>Not controlled</option></select></div>
      </div>
      <label for="v_notes">Notes for the ambulance crew and hospital</label>
      <textarea id="v_notes" rows="2" placeholder="e.g. Open fracture right leg, tourniquet at 14:05"></textarea>
      <div class="row" style="margin-top:10px"><button onclick="sendReport(this)">Send report</button>
        <button class="secondary" onclick="handover()">Hand over &amp; finish</button></div>
    </fieldset>`;
}

function renderLog() {
  const r = me();
  setHTML("log", r.log.length ? r.log.slice().reverse().map(l =>
    `<div style="margin:4px 0">${l.case_id} · ${l.kind === "scene" ? "first aid at scene" : "helped at facility"} · ${esc(l.outcome)} <span class="badge green">Rah-Veer evidence</span></div>`).join("") : empty("Nothing yet. Cases you help with appear here.", "award"));
}

function renderMap() {
  map._layer.clearLayers();
  drawAll(map);
  const r = me();
  L.circle([r.lat, r.lng], { radius: 300, color: "#6941c6", fill: false }).addTo(map._layer);
  for (const [c] of myAlerts()) L.marker([c.lat, c.lng], { icon: icons.scene }).addTo(map._layer);
  if (r.mission) {
    const c = S.cases.find(x => x.id === r.mission.case_id);
    const t = r.mission.kind === "scene" ? c : S.hospitals.find(h => h.id === c.hospital_id);
    L.marker([c.lat, c.lng], { icon: icons.scene }).addTo(map._layer);
    L.polyline([[r.lat, r.lng], [t.lat, t.lng]], { color: "#15803d", dashArray: "6 6" }).addTo(map._layer);
  }
}

let viewSetFor = null;
function autoView() {
  // Highway responders start with the expressway in view; city responders with Bengaluru.
  const r = me();
  if (viewSetFor === rid) return;
  viewSetFor = rid;
  if (r.mode === "travelling" || !inCity(r)) map.fitBounds(HIGHWAY_VIEW); else map.setView([r.lat, r.lng], 13);
}

function render() { autoView(); renderProfile(); renderAlerts(); renderMission(); renderLog(); renderMap(); }
startPolling(render);
