header("/police");
const map = makeMap("map");
let lastKey = "";
const seen = new Set();

async function setStatus(id, status) {
  try { await api(`/api/police/${id}`, { status }); lastKey = ""; } catch (e) { fail(e); }
}

const STATUS = { new: ["red", "NEW"], clearing: ["amber", "Clearing"], cleared: ["green", "Route cleared"], closed: ["", "Closed"] };

function render() {
  const active = S.police_alerts.filter(p => p.status !== "closed");
  const closed = S.police_alerts.filter(p => p.status === "closed");
  for (const p of active) if (!seen.has(p.id)) { seen.add(p.id); if (lastKey) toast(`New route alert ${p.id}`); }

  const key = JSON.stringify(active.map(p => {
    const a = S.ambulances.find(x => x.id === p.ambulance_id);
    return [p.id, p.status, Math.round(etaMin(a, p.to))];
  }));
  if (key !== lastKey) {
    lastKey = key;
    document.getElementById("active").innerHTML = active.length ? active.map(p => {
      const a = S.ambulances.find(x => x.id === p.ambulance_id);
      const [cls, txt] = STATUS[p.status];
      return `<div class="option">
        <div class="row"><span class="title">${p.id} · ${esc(p.ambulance_id)}</span>${sevBadge(p.severity)}${p.zone === "highway" ? '<span class="badge blue">expressway</span>' : ""}<span class="badge ${cls}">${txt}</span></div>
        <div class="muted">To <b>${esc(p.hospital)}</b> · ~${etaMin(a, p.to).toFixed(0)} min away</div>
        <div class="row" style="margin-top:6px">
          <button class="small" ${p.status !== "new" ? "disabled" : ""} onclick="setStatus('${p.id}','clearing')">Unit sent: clearing</button>
          <button class="secondary small" ${p.status === "cleared" ? "disabled" : ""} onclick="setStatus('${p.id}','cleared')">Route cleared</button>
        </div></div>`;
    }).join("") : empty("No active alerts. Routes appear when an ambulance picks a hospital.");
  }
  setHTML("closed", closed.length ? closed.map(p =>
    `<div class="row" style="margin:4px 0">${p.id} · ${esc(p.hospital)} ${sevBadge(p.severity)}
     <span class="muted">${p.ack_sim_min !== null ? `handled in ${(p.ack_sim_min - p.created_sim_min).toFixed(0)} min` : "not acknowledged"}</span></div>`).join("") : empty("None yet.", "clock"));

  map._layer.clearLayers();
  drawAll(map);
  setHTML("patrols", S.patrols.map(p => {
    const c = p.case_id && S.cases.find(x => x.id === p.case_id);
    return `<div class="row" style="margin:4px 0">${ic("shield")} <b>${esc(p.id)}</b> <span class="badge ${p.status === "available" ? "green" : "amber"}">${p.status.replace("_", " ")}</span>
      ${c ? `<span class="muted">${c.id} · ${esc(c.label)}</span>` : ""}</div>`;
  }).join(""));
  for (const p of active) {
    const a = S.ambulances.find(x => x.id === p.ambulance_id);
    const col = p.status === "cleared" ? "#15803d" : p.status === "clearing" ? "#d97706" : "#d7263d";
    L.polyline([[a.lat, a.lng], [p.to.lat, p.to.lng]], { color: col, weight: 5, opacity: .8 })
      .bindTooltip(`${p.id}: route to ${esc(p.hospital)}`).addTo(map._layer);
  }
}

startPolling(render);
