header("/ambulance");
const map = makeMap("map");
const pinLayer = L.layerGroup().addTo(map);
let pin = null;
let selected = null;      // selected case id
let lastRecKey = "";      // avoid re-rendering the recommendation every second
let prefilledFor = null;  // case id whose hints were copied into the assess form
let optionsFilled = false;

map.on("click", e => {
  pin = { lat: e.latlng.lat, lng: e.latlng.lng };
  pinLayer.clearLayers();
  L.marker([pin.lat, pin.lng], { icon: icons.scene }).addTo(pinLayer);
  document.getElementById("pinText").textContent = `Picked: ${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}`;
  document.getElementById("createBtn").disabled = false;
});

document.getElementById("createBtn").onclick = async e => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const c = await api("/api/cases", {
      ...pin, label: document.getElementById("label").value,
      severity: document.getElementById("callSev").value, direction: +document.getElementById("callDir").value,
    });
    selected = c.id; pin = null; pinLayer.clearLayers(); lastRecKey = "";
    document.getElementById("pinText").textContent = "No location picked yet.";
    document.getElementById("createBtn").disabled = true;
    document.getElementById("label").value = "";
    toast(`${c.id}: ${c.ambulance_id} dispatched`);
  } catch (err) { fail(err); btn.disabled = !pin; }
};

document.getElementById("caseSel").onchange = e => {
  selected = e.target.value; lastRecKey = "";
  render();
};

document.getElementById("askBtn").onclick = async () => {
  try {
    await api(`/api/cases/${selected}/recommend`, {
      case_type: document.getElementById("caseType").value,
      severity: document.getElementById("severity").value,
      patient_qr: document.getElementById("qr").value || null,
    });
    lastRecKey = "";
  } catch (e) { fail(e); }
};

async function skip() { try { await api(`/api/cases/${selected}/skip-to-scene`, {}); } catch (e) { fail(e); } }
async function go(hid) {
  try { await api(`/api/cases/${selected}/assign`, { hospital_id: hid }); toast("Hospital pre-alerted. Patient on the way."); lastRecKey = ""; }
  catch (e) { fail(e); }
}

function fillOptions() {
  if (optionsFilled) return;
  document.getElementById("caseType").innerHTML =
    Object.entries(S.case_types).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  document.getElementById("severity").innerHTML =
    S.severities.map(s => `<option value="${s}">${s}</option>`).join("");
  optionsFilled = true;
}

function prefill(c) {
  // Copy what the caller / SOS triage said into the assessment form, once per case. Crew can change it.
  if (!c || prefilledFor === c.id) return;
  prefilledFor = c.id;
  if (c.case_type) document.getElementById("caseType").value = c.case_type;
  if (c.severity) document.getElementById("severity").value = c.severity;
  document.getElementById("qr").value = c.patient_qr || "";
}

function renderCaseSelect() {
  const sel = document.getElementById("caseSel");
  if (!selected && S.cases.length) selected = S.cases[S.cases.length - 1].id;
  const html = S.cases.length
    ? S.cases.slice().reverse().map(c => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${c.id} · ${c.source.toUpperCase()} · ${esc(c.label)} · ${STATUS_TEXT[c.status]}</option>`).join("")
    : `<option>No cases yet: create one above</option>`;
  setHTML(sel, html);
  if (selected) sel.value = selected;
}

function responderBlock(c) {
  const acc = c.responder_alerts.find(a => a.status === "accepted");
  const pending = c.responder_alerts.filter(a => a.status === "pending").length;
  let html = "";
  if (acc) {
    const r = S.responders.find(x => x.id === acc.responder_id);
    const st = { to_scene: `coming, ~${etaMin(r, acc.kind === "scene" ? c : S.hospitals.find(h => h.id === c.hospital_id)).toFixed(0)} min`,
                 at_scene: "at the scene now", to_facility: "going to the facility", at_facility: "waiting at the facility" }[r.status] || "handed over";
    html += `<div class="option">${ic("steth")} <b>${esc(r.name)}</b> <span class="badge green">Verified</span> <span class="muted">${esc(r.role)} · ${st}</span>
      ${c.responder_lead_min ? `<div class="muted">Reached ~${c.responder_lead_min.toFixed(0)} min before the ambulance</div>` : ""}</div>`;
  } else if (pending) {
    html += `<div class="line muted">${ic("steth")}Alarm sent to ${pending} verified responder(s), waiting for one to accept…</div>`;
  }
  if (c.responder_report) {
    const rp = c.responder_report, v = rp.vitals || {};
    html += `<div class="option report">
      <b>First-aid report from ${esc(rp.by)}</b>
      <div class="muted">${[v.pulse && `Pulse ${esc(v.pulse)}`, v.resp && `Resp ${esc(v.resp)}`, v.avpu && `AVPU ${esc(v.avpu)}`, v.bleed && `Bleeding ${esc(v.bleed)}`].filter(Boolean).join(" · ")}</div>
      ${rp.checklist.length ? `<div class="muted">✓ ${rp.checklist.map(esc).join(" · ✓ ")}</div>` : ""}
      ${rp.notes ? `<div>${esc(rp.notes)}</div>` : ""}</div>`;
  }
  if (c.patrol_id) {
    const p = S.patrols.find(x => x.id === c.patrol_id);
    html += `<div class="line muted">${ic("shield")}${esc(p.id)}: ${p.case_id === c.id ? (p.status === "at_scene" ? "securing the scene" : "on the way to secure the scene") : "left the scene"}</div>`;
  }
  return html;
}

function renderStatus(c) {
  const el = document.getElementById("status");
  if (!c) { setHTML(el, empty("No case yet. Click the map, then create one.", "pin")); document.getElementById("askHint").hidden = false; return; }
  const a = S.ambulances.find(x => x.id === c.ambulance_id);
  let eta = "";
  if (c.status === "to_scene") eta = `ETA to scene ~${etaMin(a, c).toFixed(0)} min`;
  if (c.status === "to_hospital") {
    const h = S.hospitals.find(x => x.id === c.hospital_id);
    eta = `ETA to ${esc(h.name)} ~${etaMin(a, h).toFixed(0)} min`;
  }
  setHTML(el, `
    <div class="row"><b>${esc(a.id)}</b><span class="muted">${esc(a.crew)} · ${a.type} · ${esc(a.operator)}</span></div>
    <div class="row" style="margin-top:6px"><span class="badge blue">${STATUS_TEXT[c.status]}</span> ${sevBadge(c.severity)} ${zoneBadge(c)}
      ${c.patient_registered ? '<span class="badge amber">Registered patient</span>' : ""}</div>
    ${c.triage ? `<div class="muted" style="margin-top:4px">SOS triage: ${esc(c.triage.what)} · awake: ${esc(c.triage.conscious)} · heavy bleeding: ${esc(c.triage.bleeding)} · by ${esc(c.reporter)}</div>` : ""}
    <div class="big" style="margin-top:6px;font-size:20px">${eta}</div>
    ${responderBlock(c)}
    ${c.status === "to_scene" ? '<button class="secondary small" style="margin-top:8px" onclick="skip()">Demo: skip to scene</button>' : ""}`);
  document.getElementById("askBtn").disabled = c.status !== "at_scene";
  document.getElementById("askHint").hidden = c.status === "at_scene";
}

function renderRec(c) {
  const card = document.getElementById("recCard");
  const rec = c && c.recommendation;
  if (!rec) { card.hidden = true; return; }
  card.hidden = false;
  const key = JSON.stringify([c.id, c.status, c.hospital_id, c.hospital_ack, rec.pick.hospital_id, rec.ranked.length, c.severity, c.case_type]);
  if (key === lastRecKey) return;
  lastRecKey = key;
  const canGo = c.status === "at_scene";
  const opt = (r, isPick, label) => `
    <div class="option ${isPick ? "pick" : ""} ${r.eligible || label ? "" : "no"}">
      <div class="row"><span class="title">${esc(r.name)}</span>${isPick ? `<span class="badge green">${ic("check")}QuickER pick</span>` : ""}<span class="badge">${esc(r.tier)}</span>
        ${r.designated ? '<span class="badge green">cashless</span>' : ""}</div>
      <div class="muted">${r.km} km · ~${r.eta_min.toFixed(0)} min
        ${r.eligible ? "" : ` · <span class="bad">Can't take: ${r.problems.join(", ")}</span>`}
        ${r.notes.length ? ` · ${r.notes.join(", ")}` : ""}</div>
      ${canGo && (r.eligible || rec.stabilise_only || label) ? `<button class="${isPick ? "" : "secondary"} small" style="margin-top:6px" onclick="go('${r.hospital_id}')">${label || "Go here &amp; pre-alert"}</button>` : ""}
    </div>`;
  const others = rec.ranked.filter(r => r.hospital_id !== rec.pick.hospital_id).slice(0, 6);
  const st = rec.stabilise_option;
  document.getElementById("rec").innerHTML = `
    ${rec.minutes_saved > 0 ? `<div class="note"><div class="big">~${rec.minutes_saved.toFixed(0)} min saved</div>
      <div class="muted">vs going to the nearest facility first</div></div>` : ""}
    ${rec.stabilise_only ? '<div class="note warn">Stabilise only: no hospital can fully treat this right now.</div>' : ""}
    <div class="muted" style="margin-bottom:6px">${esc(rec.comparison)}</div>
    ${opt(rec.pick, true)}
    ${st ? `<div class="note info"><b>Golden-hour option</b>: proper care is ~${rec.pick.eta_min.toFixed(0)} min away (more than 60).
       Stabilise first at the nearest facility with a doctor on duty, then transfer.</div>${opt(st, false, "Go here to stabilise")}` : ""}
    <details><summary class="muted">Other facilities (${others.length})</summary>${others.map(r => opt(r, false)).join("")}</details>
    ${c.hospital_id ? `<div class="muted" style="margin-top:8px">Going to <b>${esc(S.hospitals.find(h => h.id === c.hospital_id).name)}</b>${c.hospital_ack ? " · hospital ready" : " · waiting for hospital to acknowledge"}</div>` : ""}`;
}

function renderTimeline(c) {
  setHTML("timeline", c
    ? c.events.slice().reverse().map(e => `<li><span class="t">${e.sim_min.toFixed(0)} min</span><span>${esc(e.text)}</span></li>`).join("")
    : '<li class="muted">Events appear here once a case is created.</li>');
}

function renderMap(c) {
  map._layer.clearLayers();
  drawAll(map);
  for (const x of S.cases.filter(x => x.status !== "at_hospital" && x.status !== "cancelled")) {
    L.marker([x.lat, x.lng], { icon: icons.scene }).bindTooltip(`${x.id} · ${esc(x.label)}`).addTo(map._layer);
  }
  if (c && c.hospital_id && c.status === "to_hospital") {
    const h = S.hospitals.find(x => x.id === c.hospital_id);
    const a = S.ambulances.find(x => x.id === c.ambulance_id);
    L.polyline([[a.lat, a.lng], [h.lat, h.lng]], { color: "#d7263d", dashArray: "6 6" }).addTo(map._layer);
  }
}

let viewSetFor = null;
function render() {
  fillOptions();
  renderCaseSelect();
  const c = S.cases.find(x => x.id === selected);
  if (c && viewSetFor !== c.id) { viewSetFor = c.id; map.setView([c.lat, c.lng], c.zone === "highway" ? 11 : 13); }
  prefill(c);
  renderStatus(c);
  renderRec(c);
  renderTimeline(c);
  renderMap(c);
}

startPolling(render);
