header("/hospital");
const map = makeMap("map");
let hid = new URLSearchParams(location.search).get("h") || "H03";
let bgCase = null;
let lastIncomingKey = "";
let seen = new Set();

document.getElementById("hospSel").onchange = e => {
  hid = e.target.value; lastIncomingKey = ""; seen = new Set();
  history.replaceState(null, "", `?h=${hid}`);
  render();
};

async function bed(key, delta) {
  const h = S.hospitals.find(x => x.id === hid);
  try { await api(`/api/hospitals/${hid}/beds`, { [key]: Math.max(0, h[key] + delta) }); }
  catch (e) { fail(e); }
}

async function toggleDoctor() {
  const h = S.hospitals.find(x => x.id === hid);
  try { await api(`/api/hospitals/${hid}/beds`, { doctor_now: !h.doctor_now }); } catch (e) { fail(e); }
}

function reportHtml(c) {
  const parts = [];
  const acc = c.responder_alerts.find(a => a.status === "accepted");
  if (acc) {
    const r = S.responders.find(x => x.id === acc.responder_id);
    parts.push(`<div class="line muted">${ic("steth")}${esc(r.name)} (verified) ${acc.kind === "facility" ? (r.status === "at_facility" ? "is here to help receive" : "is coming to help receive") : "gave first aid at the scene"}</div>`);
  }
  if (c.responder_report) {
    const v = c.responder_report.vitals || {};
    parts.push(`<div class="muted">Report: ${[v.pulse && "pulse " + esc(v.pulse), v.resp && "resp " + esc(v.resp), v.avpu && "AVPU " + esc(v.avpu), v.bleed && "bleeding " + esc(v.bleed)].filter(Boolean).join(", ")}${c.responder_report.notes ? " · " + esc(c.responder_report.notes) : ""}</div>`);
  }
  return parts.join("");
}

async function ack(cid) {
  try { await api(`/api/cases/${cid}/ack`, {}); lastIncomingKey = ""; } catch (e) { fail(e); }
}

const bgModal = document.getElementById("bgModal"), bgForm = document.getElementById("bgForm"), bgError = document.getElementById("bgError");
function openBG(cid) {
  bgCase = cid;
  bgForm.reset(); bgForm.hidden = false; bgError.hidden = true;
  document.getElementById("cardOut").innerHTML = "";
  bgModal.showModal();
}
function closeModal() { bgModal.close(); }
// Remove patient details from the page as soon as the dialog closes (Close button or Esc).
bgModal.addEventListener("close", () => { document.getElementById("cardOut").innerHTML = ""; bgForm.reset(); });

bgForm.onsubmit = async ev => {
  ev.preventDefault();
  const doctor = document.getElementById("docId"), reason = document.getElementById("reason");
  const missing = [doctor, reason].find(x => !x.value.trim());
  bgError.hidden = true;
  if (missing) {
    bgError.textContent = missing === doctor ? "Enter your doctor ID." : "Enter why you need this card now.";
    bgError.hidden = false; missing.focus(); return;
  }
  const btn = document.getElementById("bgGo");
  btn.disabled = true;
  try {
    const r = await api(`/api/cases/${bgCase}/break-glass`, { doctor_id: doctor.value, reason: reason.value });
    const p = r.card;
    const list = xs => xs.length ? xs.map(esc).join(", ") : "None known";
    bgForm.hidden = true;
    document.getElementById("cardOut").innerHTML = `
      <div class="card-emergency" role="status">
        <div class="big">Blood group ${esc(p.blood_group)}</div>
        <dl>
          <dt>Allergies</dt><dd>${list(p.allergies)}</dd>
          <dt>Conditions</dt><dd>${list(p.conditions)}</dd>
          <dt>Medications</dt><dd>${list(p.medications)}</dd>
          <dt>Emergency contact</dt><dd>${esc(p.emergency_contact.relation)} · ${esc(p.emergency_contact.phone)}</dd>
        </dl>
      </div>
      <div class="muted" style="margin-top:6px">Logged as entry #${r.audit_entry.index} · hash <code>${r.audit_entry.hash.slice(0, 16)}…</code></div>`;
  } catch (e) { bgError.textContent = e.message; bgError.hidden = false; }
  btn.disabled = false;
};

function renderHospital() {
  const sel = document.getElementById("hospSel");
  const html = S.hospitals.map(h => `<option value="${h.id}" ${h.id === hid ? "selected" : ""}>${esc(h.name)}</option>`).join("");
  setHTML(sel, html);
  sel.value = hid;
  const h = S.hospitals.find(x => x.id === hid);
  setHTML("hospInfo", `
    ${h.capabilities.map(c => `<span class="badge">${c}</span>`).join(" ")}
    ${h.designated ? '<span class="badge green">cashless scheme</span>' : '<span class="badge amber">not cashless-designated</span>'}
    <span class="badge">${esc(h.tier)}</span>
    <div class="row" style="margin-top:8px"><span class="badge ${h.doctor_now ? "green" : "red"}">${h.doctor_now ? "Doctor on duty now" : "No doctor on duty now"}</span>
      <button class="secondary small" onclick="toggleDoctor()">${h.doctor_now ? "Mark as off duty" : "Mark as on duty"}</button></div>`);
  document.getElementById("bg").textContent = h.beds_general;
  document.getElementById("bi").textContent = h.beds_icu;
}

function renderIncoming() {
  const h = S.hospitals.find(x => x.id === hid);
  const inc = S.cases.filter(c => c.hospital_id === hid && c.status === "to_hospital");
  const done = S.cases.filter(c => c.hospital_id === hid && c.status === "at_hospital");

  for (const c of inc) if (!seen.has(c.id)) { seen.add(c.id); if (lastIncomingKey) toast(`New pre-alert: ${c.id} (${c.severity})`); }

  const key = JSON.stringify(inc.map(c => [c.id, c.hospital_ack, Math.round(etaMin(S.ambulances.find(a => a.id === c.ambulance_id), h)), c.responder_report && c.responder_report.sim_min, c.responder_alerts.map(a => a.status).join()]));
  if (key !== lastIncomingKey) {
    lastIncomingKey = key;
    document.getElementById("incoming").innerHTML = inc.length ? inc.map(c => {
      const a = S.ambulances.find(x => x.id === c.ambulance_id);
      return `<div class="option">
        <div class="row"><span class="title">${c.id} · ${esc(S.case_types[c.case_type])}</span>${sevBadge(c.severity)}</div>
        <div class="muted">${esc(a.id)} (${a.type}, ${esc(a.operator)}) · from ${esc(c.label)} ${zoneBadge(c)}</div>
        ${reportHtml(c)}
        <div class="big">~${etaMin(a, h).toFixed(0)} min</div>
        <div class="row" style="margin-top:6px">
          ${c.hospital_ack ? `<span class="badge green">${ic("check")}Team ready</span>` : `<button class="small" onclick="ack('${c.id}')">Acknowledge: team ready</button>`}
          ${c.patient_registered ? `<button class="secondary small" onclick="openBG('${c.id}')">${ic("lock")}Emergency card (break glass)</button>` : '<span class="muted">Unknown patient: no card</span>'}
        </div></div>`;
    }).join("") : empty("No ambulance on the way right now.");
  }
  setHTML("done", done.length ? done.map(c =>
    `<div class="row" style="margin:4px 0">${c.id} · ${esc(S.case_types[c.case_type])} ${sevBadge(c.severity)}
      ${c.minutes_saved > 0 ? `<span class="badge green">~${c.minutes_saved.toFixed(0)} min saved</span>` : ""}
      ${c.patient_registered ? `<button class="secondary small" onclick="openBG('${c.id}')">${ic("lock")}Card</button>` : ""}</div>`).join("") : empty("None yet.", "clock"));
}

function renderMap() {
  map._layer.clearLayers();
  drawAll(map, h => { hid = h.id; document.getElementById("hospSel").value = hid; lastIncomingKey = ""; render(); });
  const h = S.hospitals.find(x => x.id === hid);
  L.circle([h.lat, h.lng], { radius: 600, color: "#101828", fill: false }).addTo(map._layer);
  for (const c of S.cases.filter(c => c.hospital_id === hid && c.status === "to_hospital")) {
    const a = S.ambulances.find(x => x.id === c.ambulance_id);
    L.polyline([[a.lat, a.lng], [h.lat, h.lng]], { color: "#d7263d", dashArray: "6 6" }).addTo(map._layer);
  }
}

let viewSetFor = null;
function render() {
  const h = S.hospitals.find(x => x.id === hid);
  if (viewSetFor !== hid) { viewSetFor = hid; map.setView([h.lat, h.lng], h.highway ? 11 : 13); }
  renderHospital(); renderIncoming(); renderMap();
}
startPolling(render);
