"""In-memory demo state: hospitals, ambulances, patrols, Good Samaritan responders, cases, police alerts, audit log.

Everything resets when the server restarts (or via POST /api/reset). Mock data only.
"""
import copy
import json
from pathlib import Path

from . import config
from .audit import AuditChain
from .geo import (CORRIDOR, HIGHWAY_NAME, PATROLS, eta_min, in_city, on_highway, road_km, speed_at)
from .matching import recommend

DATA = Path(__file__).parent / "data"
SPEED_KITS = {"trauma kit", "tourniquet", "AED"}


def _load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def _move(obj, target, kind, dt_min):
    """Move obj toward target. Returns True on arrival."""
    step_km = speed_at(obj["lat"], obj["lng"], kind) * dt_min / 60
    remaining = road_km(obj["lat"], obj["lng"], target["lat"], target["lng"])
    if remaining <= step_km:
        obj["lat"], obj["lng"] = target["lat"], target["lng"]
        return True
    f = step_km / remaining
    obj["lat"] += (target["lat"] - obj["lat"]) * f
    obj["lng"] += (target["lng"] - obj["lng"]) * f
    return False


class State:
    def __init__(self):
        self.reset()

    # ================= setup =================
    def reset(self):
        self.hospitals = _load("hospitals.json")
        self.ambulances = []
        for a in _load("ambulances.json"):
            a.update({"status": "available", "case_id": None, "target": None,
                      "home": {"lat": a["lat"], "lng": a["lng"]}})
            self.ambulances.append(a)
        self.patrols = []
        for p in copy.deepcopy(PATROLS):
            p.update({"status": "available", "case_id": None, "target": None,
                      "home": {"lat": p["lat"], "lng": p["lng"]}})
            self.patrols.append(p)
        self.responders = []
        for r in _load("responders.json"):
            r.update({"status": "idle", "mission": None, "target": None, "log": [], "verified": True})
            if r["mode"] == "travelling":
                r["lat"], r["lng"] = CORRIDOR.point_at(r["s_km"])
            r["home"] = {"lat": r["lat"], "lng": r["lng"]}
            self.responders.append(r)
        self.patients = {p["qr_id"]: p for p in _load("patients.json")}
        self.user = {"id": "U1", "name": "Asha R.", "phone": "+91 98XXX XX111", "phone_verified": True,
                     "qr": "QR-1001", "contacts": [{"relation": "Mother", "phone": "+91 98XXX XX101"}],
                     "false_alarms": 0}
        self.cases = []
        self.police_alerts = []
        self.audit = AuditChain()
        self.sim_min = 0.0

    # ================= helpers =================
    def hospital(self, hid):
        return next((h for h in self.hospitals if h["id"] == hid), None)

    def ambulance(self, aid):
        return next((a for a in self.ambulances if a["id"] == aid), None)

    def responder(self, rid):
        return next((r for r in self.responders if r["id"] == rid), None)

    def patrol(self, pid):
        return next((p for p in self.patrols if p["id"] == pid), None)

    def case(self, cid):
        return next((c for c in self.cases if c["id"] == cid), None)

    def _event(self, case, text):
        case["events"].append({"sim_min": round(self.sim_min, 1), "text": text})

    def _now(self):
        return round(self.sim_min, 1)

    # ================= step 1: a case is created =================
    def _new_case(self, lat, lng, *, label="", source="112", severity="high", case_type=None,
                  direction=1, reporter="112 caller", patient_qr=None, vehicle=None, booked_hospital=None):
        free = [a for a in self.ambulances if a["status"] == "available" and (not vehicle or a["type"] == vehicle)]
        if not free:
            raise ValueError("No ambulance free right now" + (f" of type {vehicle}" if vehicle else ""))
        amb = min(free, key=lambda a: eta_min(a["lat"], a["lng"], lat, lng))
        zone = "highway" if on_highway(lat, lng) else ("city" if in_city(lat, lng) else "outside")
        cid = f"C{len(self.cases) + 1:03d}"
        qr = (patient_qr or "").strip().upper() or None
        case = {
            "id": cid, "lat": lat, "lng": lng, "label": label or f"{lat:.4f}, {lng:.4f}",
            "zone": zone, "direction": 1 if int(direction) >= 0 else -1, "source": source, "reporter": reporter,
            "ambulance_id": amb["id"], "status": "to_scene", "created_sim_min": self._now(),
            "case_type": case_type, "severity": severity, "patient_qr": qr,
            "patient_registered": bool(qr and qr in self.patients),
            "recommendation": None, "hospital_id": None, "hospital_ack": False, "booked_hospital": booked_hospital,
            "police_alert_id": None, "police_intimation_sim_min": None, "patrol_id": None,
            "scene_eta_min": round(eta_min(amb["lat"], amb["lng"], lat, lng), 1),
            "minutes_saved": 0.0, "events": [],
            "responder_alerts": [], "last_alert_sim": None, "responder_report": None,
            "responder_lead_min": None, "fare": None, "triage": None,
        }
        amb.update({"status": "to_scene", "case_id": cid, "target": {"lat": lat, "lng": lng}})
        self.cases.append(case)
        where = {"highway": "on the Bengaluru–Mysuru Expressway", "city": "in Bengaluru", "outside": "outside the city"}[zone]
        src = {"112": "112 call", "sos": "SOS", "booking": "Booking"}[source]
        self._event(case, f"{src} received {where}. {amb['id']} ({amb['operator']}, {amb['type']}) dispatched, "
                          f"ETA ~{case['scene_eta_min']:.0f} min.")

        if zone == "highway":
            self._dispatch_patrol(case)
        if source != "booking" and severity in config.RESPONDER_SEVERITIES:
            self._alert_responders(case, "scene")
        return case

    def create_case(self, lat, lng, label="", severity="high", direction=1):
        """Called from the ambulance / 112 screen."""
        if severity not in config.SEVERITIES:
            raise ValueError("Unknown severity")
        return self._new_case(lat, lng, label=label, source="112", severity=severity, direction=direction)

    # ---------- user portal ----------
    def sos(self, lat, lng, who="me", conscious="unknown", bleeding="no", what="crash", anonymous=False,
            direction=1, label=""):
        if what not in config.SOS_WHAT:
            raise ValueError("Unknown emergency type")
        case_type, what_label = config.SOS_WHAT[what]
        if conscious == "no" or bleeding == "yes":
            severity = "critical"
        elif what in ("crash", "chest", "burns"):
            severity = "high"
        else:
            severity = "medium"
        reporter = "Anonymous bystander" if anonymous else f"{self.user['name']} (verified phone)"
        qr = self.user["qr"] if who == "me" else None
        case = self._new_case(lat, lng, label=label or what_label, source="sos", severity=severity, case_type=case_type,
                              direction=direction, reporter=reporter, patient_qr=qr)
        case["triage"] = {"who": who, "conscious": conscious, "bleeding": bleeding, "what": what_label}
        self._event(case, f"SOS triage: {what_label}; conscious: {conscious}; heavy bleeding: {bleeding} -> {severity}.")
        if who == "me":
            self._event(case, f"Emergency contact ({self.user['contacts'][0]['relation']}) notified by SMS (simulated).")
        if anonymous:
            self._event(case, "Reporter chose to stay anonymous (Good Samaritan rules).")
        return case

    def book(self, lat, lng, vehicle="BLS", hospital_id=None, label=""):
        h = self.hospital(hospital_id)
        if not h:
            raise ValueError("Pick a destination hospital for a non-emergency booking")
        if vehicle not in config.FARE:
            raise ValueError("Vehicle must be BLS or ALS")
        km = road_km(lat, lng, h["lat"], h["lng"])
        fare = config.FARE[vehicle]["base"] + config.FARE[vehicle]["per_km"] * km
        case = self._new_case(lat, lng, label=label or "Scheduled transfer", source="booking", severity="low",
                              case_type="minor", reporter=self.user["name"], vehicle=vehicle, booked_hospital=hospital_id)
        case["fare"] = {"vehicle": vehicle, "km": round(km, 1), "amount": int(round(fare / 10) * 10)}
        self._event(case, f"Fare shown upfront: ~Rs {case['fare']['amount']} ({vehicle}, {km:.0f} km to {h['name']}).")
        return case

    def cancel(self, cid):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        if case["status"] != "to_scene":
            raise ValueError("Can only cancel before the ambulance reaches you")
        case["status"] = "cancelled"
        amb = self.ambulance(case["ambulance_id"])
        amb.update({"status": "returning", "case_id": None, "target": dict(amb["home"])})
        self._release_all(case, "case cancelled")
        if case["source"] == "sos":
            self.user["false_alarms"] += 1
        self._event(case, "Cancelled by the user (false alarm). Ambulance and responders released.")
        return case

    # ================= Good Samaritan responders =================
    def responder_eta(self, r, lat, lng, case_dir=1):
        """(minutes, note) for a responder to reach (lat, lng)."""
        if r["mode"] == "travelling" and r["status"] == "idle" and on_highway(lat, lng):
            s_case, _ = CORRIDOR.project(lat, lng)
            delta = (s_case - r["s_km"]) * r["dir"]
            same_side = r["dir"] == case_dir
            if same_side and delta >= 0:
                km, note = delta, "same side, behind the crash"
            elif not same_side:
                km, note = abs(s_case - r["s_km"]) + config.UTURN_PENALTY_KM, "other side: needs a U-turn"
            else:
                km, note = abs(delta) + 2 * config.UTURN_PENALTY_KM, "already past the crash: two U-turns"
            return km / config.HIGHWAY_RESPONDER_SPEED_KMH * 60, note
        return eta_min(r["lat"], r["lng"], lat, lng, kind="responder"), "by road"

    def _alert_responders(self, case, kind):
        amb = self.ambulance(case["ambulance_id"])
        if kind == "scene":
            tlat, tlng = case["lat"], case["lng"]
            deadline = eta_min(amb["lat"], amb["lng"], tlat, tlng)
            if deadline <= config.RESPONDER_TRIGGER_MIN:
                if not case["responder_alerts"]:
                    self._event(case, f"Ambulance is only ~{deadline:.0f} min away: no responder alarm needed.")
                return 0
        else:
            h = self.hospital(case["hospital_id"])
            tlat, tlng = h["lat"], h["lng"]
            deadline = eta_min(amb["lat"], amb["lng"], tlat, tlng)
        already = {a["responder_id"] for a in case["responder_alerts"] if a["kind"] == kind}
        cands = []
        for r in self.responders:
            if not r["on_duty"] or r["status"] != "idle" or r["id"] in already:
                continue
            eta, note = self.responder_eta(r, tlat, tlng, case["direction"])
            if eta < deadline:
                has_kit = bool(SPEED_KITS & set(r["kit"]))
                cands.append((eta - (1 if has_kit else 0), eta, note, r))
        cands.sort(key=lambda x: x[0])
        batch = cands[:config.RESPONDER_ALERT_BATCH]
        for _, eta, note, r in batch:
            case["responder_alerts"].append({"responder_id": r["id"], "name": r["name"], "kind": kind,
                                             "status": "pending", "eta_min": round(eta, 1), "route_note": note,
                                             "sim_min": self._now()})
        if batch:
            case["last_alert_sim"] = self._now()
            what = ("at the scene" if kind == "scene"
                    else f"to help receive the patient at {self.hospital(case['hospital_id'])['name']}")
            self._event(case, f"Alarm sent to {len(batch)} verified responder(s) {what}: "
                              + ", ".join(f"{r['name']} (~{eta:.0f} min)" for _, eta, _, r in batch) + ".")
        elif not already:
            self._event(case, "No verified responder on duty can beat the ambulance.")
        return len(batch)

    def _accepted(self, case, kind):
        return next((a for a in case["responder_alerts"] if a["kind"] == kind and a["status"] == "accepted"), None)

    def responder_accept(self, rid, cid):
        r, case = self.responder(rid), self.case(cid)
        if not r or not case:
            raise KeyError("responder or case")
        alert = next((a for a in case["responder_alerts"] if a["responder_id"] == rid and a["status"] == "pending"), None)
        if not alert:
            raise ValueError("No open alert for you on this case")
        if self._accepted(case, alert["kind"]):
            alert["status"] = "covered"
            raise ValueError("Another responder already accepted. Thank you!")
        if r["status"] != "idle":
            raise ValueError("You are already on another case")
        alert["status"] = "accepted"
        alert["accepted_sim"] = self._now()
        for a in case["responder_alerts"]:
            if a["kind"] == alert["kind"] and a["status"] == "pending":
                a["status"] = "covered"
        if alert["kind"] == "scene":
            target = {"lat": case["lat"], "lng": case["lng"]}
            r["status"] = "to_scene"
        else:
            h = self.hospital(case["hospital_id"])
            target = {"lat": h["lat"], "lng": h["lng"]}
            r["status"] = "to_facility"
        r.update({"mission": {"case_id": cid, "kind": alert["kind"]}, "target": target})
        self._event(case, f"{r['name']} ({r['role'].split(' ·')[0]}, verified) accepted, ETA ~{alert['eta_min']:.0f} min.")
        return case

    def responder_decline(self, rid, cid):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        for a in case["responder_alerts"]:
            if a["responder_id"] == rid and a["status"] == "pending":
                a["status"] = "declined"
        return case

    def responder_duty(self, rid, on_duty):
        r = self.responder(rid)
        if not r:
            raise KeyError(rid)
        if not on_duty and r["status"] not in ("idle", "returning"):
            raise ValueError("Finish or hand over your current case first")
        r["on_duty"] = bool(on_duty)
        return r

    def responder_report(self, rid, checklist, vitals, notes):
        r = self.responder(rid)
        if not r or not r["mission"]:
            raise ValueError("You are not on a case")
        case = self.case(r["mission"]["case_id"])
        case["responder_report"] = {"by": r["name"], "role": r["role"], "checklist": checklist,
                                    "vitals": vitals, "notes": notes, "sim_min": self._now()}
        self._event(case, f"{r['name']} sent a first-aid report to the ambulance crew and hospital.")
        return case

    def responder_handover(self, rid):
        r = self.responder(rid)
        if not r or not r["mission"]:
            raise ValueError("You are not on a case")
        case = self.case(r["mission"]["case_id"])
        self._release_responder(r, case, "handed over")
        return case

    def _release_responder(self, r, case, why):
        r["log"].append({"case_id": case["id"], "kind": r["mission"]["kind"], "sim_min": self._now(), "outcome": why})
        r["mission"] = None
        if r["mode"] == "travelling":
            s, _ = CORRIDOR.project(r["lat"], r["lng"])
            r["s_km"] = s
            lat, lng = CORRIDOR.point_at(s)
            r.update({"status": "returning", "target": {"lat": lat, "lng": lng}})
        else:
            r.update({"status": "returning", "target": dict(r["home"])})
        self._event(case, f"{r['name']} {why}. Logged for Rah-Veer recognition.")

    def _release_all(self, case, why):
        for a in case["responder_alerts"]:
            if a["status"] == "pending":
                a["status"] = "cancelled"
        for r in self.responders:
            if r["mission"] and r["mission"]["case_id"] == case["id"]:
                self._release_responder(r, case, f"released ({why})")
        if case["patrol_id"]:
            p = self.patrol(case["patrol_id"])
            if p["case_id"] == case["id"]:
                p.update({"status": "returning", "case_id": None, "target": dict(p["home"])})

    # ================= highway patrol =================
    def _dispatch_patrol(self, case):
        free = [p for p in self.patrols if p["status"] == "available"]
        if not free:
            return
        p = min(free, key=lambda p: eta_min(p["lat"], p["lng"], case["lat"], case["lng"]))
        eta = eta_min(p["lat"], p["lng"], case["lat"], case["lng"])
        p.update({"status": "to_scene", "case_id": case["id"], "target": {"lat": case["lat"], "lng": case["lng"]}})
        case["patrol_id"] = p["id"]
        self._event(case, f"Highway patrol {p['id']} sent to secure the scene (~{eta:.0f} min).")

    # ================= step 2: crew at scene asks QuickER where to go =================
    def recommend_for(self, cid, case_type, severity, patient_qr=None):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        if case_type not in config.CASE_TYPES or severity not in config.SEVERITIES:
            raise ValueError("Unknown case type or severity")
        amb = self.ambulance(case["ambulance_id"])
        lat, lng = (case["lat"], case["lng"]) if case["status"] == "at_scene" else (amb["lat"], amb["lng"])
        rec = recommend(self.hospitals, lat, lng, case_type, severity)
        qr = (patient_qr or "").strip().upper() or case["patient_qr"]
        case.update({"case_type": case_type, "severity": severity, "patient_qr": qr,
                     "patient_registered": bool(qr and qr in self.patients), "recommendation": rec})
        msg = f"Assessed: {config.CASE_TYPES[case_type]['label']}, {severity}. QuickER suggests {rec['pick']['name']}."
        if rec.get("stabilise_option"):
            msg += f" Golden-hour option: stabilise at {rec['stabilise_option']['name']} first."
        self._event(case, msg)
        return rec

    # ================= step 3: crew confirms hospital =================
    def assign(self, cid, hospital_id):
        case = self.case(cid)
        h = self.hospital(hospital_id)
        if not case or not h:
            raise KeyError("case or hospital not found")
        if case["status"] != "at_scene":
            raise ValueError("Ambulance must reach the scene first")
        if not case["recommendation"]:
            raise ValueError("Get a recommendation first")
        bed_key = "beds_icu" if case["severity"] == "critical" else "beds_general"
        if h[bed_key] > 0:
            h[bed_key] -= 1
        amb = self.ambulance(case["ambulance_id"])
        amb.update({"status": "to_hospital", "target": {"lat": h["lat"], "lng": h["lng"]}})
        rec = case["recommendation"]
        pick = rec["pick"]
        case.update({"hospital_id": hospital_id, "status": "to_hospital",
                     "hospital_eta_min": round(eta_min(case["lat"], case["lng"], h["lat"], h["lng"]), 1),
                     "minutes_saved": rec["minutes_saved"] if pick["hospital_id"] == hospital_id else 0.0})
        stab = rec.get("stabilise_option")
        if stab and stab["hospital_id"] == hospital_id:
            self._event(case, f"Golden-hour plan: going to {h['name']} to stabilise, then transfer. Pre-alert sent.")
        else:
            self._event(case, f"Patient loaded. Pre-alert sent to {h['name']} (bed reserved).")

        # Scene responder hands over to the ambulance crew; patrol leaves.
        for r in self.responders:
            if r["mission"] and r["mission"]["case_id"] == cid and r["mission"]["kind"] == "scene":
                self._release_responder(r, case, "handed over to the ambulance crew")
        if case["patrol_id"]:
            p = self.patrol(case["patrol_id"])
            if p["case_id"] == cid:
                p.update({"status": "returning", "case_id": None, "target": dict(p["home"])})

        if case["source"] != "booking":
            case["police_intimation_sim_min"] = self._now()
            self._event(case, "Accident intimation logged for police (needed for cashless treatment).")
        if case["severity"] in config.POLICE_ALERT_SEVERITIES:
            alert = {"id": f"P{len(self.police_alerts) + 1:03d}", "case_id": cid, "severity": case["severity"],
                     "ambulance_id": amb["id"], "from": {"lat": case["lat"], "lng": case["lng"]},
                     "to": {"lat": h["lat"], "lng": h["lng"]}, "hospital": h["name"], "zone": case["zone"],
                     "status": "new", "created_sim_min": self._now(), "ack_sim_min": None}
            self.police_alerts.append(alert)
            case["police_alert_id"] = alert["id"]
            self._event(case, f"Traffic police control room alerted ({alert['id']}).")
        # Small centres: wake a nearby verified doctor/nurse to help receive the patient.
        if h.get("tier") in config.FACILITY_HELP_TIERS and case["severity"] in config.RESPONDER_SEVERITIES:
            self._alert_responders(case, "facility")
        return case

    def hospital_ack(self, cid):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        case["hospital_ack"] = True
        self._event(case, "Hospital acknowledged: ER team ready.")
        return case

    def police_update(self, alert_id, status):
        alert = next((p for p in self.police_alerts if p["id"] == alert_id), None)
        if not alert:
            raise KeyError(alert_id)
        if status not in {"clearing", "cleared"}:
            raise ValueError("status must be clearing or cleared")
        alert["status"] = status
        if alert["ack_sim_min"] is None:
            alert["ack_sim_min"] = self._now()
        case = self.case(alert["case_id"])
        if case:
            self._event(case, f"Traffic police: route {status}.")
        return alert

    def update_beds(self, hid, beds_general=None, beds_icu=None, doctor_now=None):
        h = self.hospital(hid)
        if not h:
            raise KeyError(hid)
        if beds_general is not None:
            h["beds_general"] = max(0, int(beds_general))
        if beds_icu is not None:
            h["beds_icu"] = max(0, int(beds_icu))
        if doctor_now is not None:
            h["doctor_now"] = bool(doctor_now)
        return h

    def skip_to_scene(self, cid):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        if case["status"] != "to_scene":
            raise ValueError("Ambulance is not on its way to the scene")
        amb = self.ambulance(case["ambulance_id"])
        amb["lat"], amb["lng"] = case["lat"], case["lng"]
        self._arrive_ambulance(amb)

    # ================= break-glass emergency card =================
    def break_glass(self, cid, doctor_id, reason):
        case = self.case(cid)
        if not case:
            raise KeyError(cid)
        if not case["patient_qr"] or case["patient_qr"] not in self.patients:
            raise ValueError("No registered patient card for this case")
        if not doctor_id.strip() or len(reason.strip()) < 5:
            raise ValueError("Doctor ID and a reason (5+ characters) are required")
        h = self.hospital(case["hospital_id"]) if case["hospital_id"] else None
        entry = self.audit.add(actor=doctor_id.strip(), hospital=h["name"] if h else None,
                               case_id=cid, patient_qr=case["patient_qr"], reason=reason.strip(),
                               action="break_glass_open_card")
        self._event(case, f"Emergency card opened by {doctor_id.strip()} (logged #{entry['index']}). "
                          "Patient's family notified (simulated).")
        return {"card": self.patients[case["patient_qr"]], "audit_entry": entry}

    # ================= simulation tick =================
    def tick(self):
        dt = config.TICK_SECONDS * config.SIM_SPEEDUP / 60  # simulated minutes per tick
        self.sim_min += dt
        for a in self.ambulances:
            if a["target"] and _move(a, a["target"], "ambulance", dt):
                self._arrive_ambulance(a)
        for p in self.patrols:
            if p["target"] and _move(p, p["target"], "ambulance", dt):
                self._arrive_patrol(p)
        for r in self.responders:
            if r["target"]:
                if _move(r, r["target"], "responder", dt):
                    self._arrive_responder(r)
            elif r["mode"] == "travelling" and r["status"] == "idle" and r["on_duty"]:
                r["s_km"] += r["dir"] * config.HIGHWAY_RESPONDER_SPEED_KMH * dt / 60
                if r["s_km"] >= CORRIDOR.length or r["s_km"] <= 0:
                    r["s_km"] = max(0.0, min(CORRIDOR.length, r["s_km"]))
                    r["dir"] *= -1
                r["lat"], r["lng"] = CORRIDOR.point_at(r["s_km"])
        # Widen responder alarms nobody has accepted yet.
        for c in self.cases:
            for kind, live in (("scene", c["status"] == "to_scene"), ("facility", c["status"] == "to_hospital")):
                if not live or self._accepted(c, kind):
                    continue
                pend = [a for a in c["responder_alerts"] if a["kind"] == kind]
                if (pend and c["last_alert_sim"] is not None
                        and self.sim_min - c["last_alert_sim"] >= config.RESPONDER_ESCALATE_MIN):
                    c["last_alert_sim"] = self._now()
                    if self._alert_responders(c, kind):
                        self._event(c, "No one accepted in 2 min: alarm widened to the next responders.")

    def _arrive_ambulance(self, a):
        case = self.case(a["case_id"]) if a["case_id"] else None
        if a["status"] == "to_scene" and case:
            a.update({"status": "at_scene", "target": None})
            case["status"] = "at_scene"
            case["scene_arrival_sim_min"] = self._now()
            self._event(case, "Ambulance reached the scene.")
            for al in case["responder_alerts"]:
                if al["kind"] == "scene" and al["status"] == "pending":
                    al["status"] = "cancelled"
            if case["booked_hospital"]:
                self.recommend_for(case["id"], "minor", "low")
                self.assign(case["id"], case["booked_hospital"])
        elif a["status"] == "to_hospital" and case:
            h = self.hospital(case["hospital_id"])
            case["status"] = "at_hospital"
            case["hospital_arrival_sim_min"] = self._now()
            self._event(case, f"Reached {h['name']}. Handover done.")
            if case["police_alert_id"]:
                alert = next(p for p in self.police_alerts if p["id"] == case["police_alert_id"])
                alert["status"] = "closed"
            self._release_all(case, "patient reached hospital")
            a.update({"status": "returning", "case_id": None, "target": dict(a["home"])})
        elif a["status"] == "returning":
            a.update({"status": "available", "target": None})

    def _arrive_patrol(self, p):
        case = self.case(p["case_id"]) if p["case_id"] else None
        if p["status"] == "to_scene" and case:
            p.update({"status": "at_scene", "target": None})
            self._event(case, f"Highway patrol {p['id']} at scene: lane blocked off, hazard lights on.")
        elif p["status"] == "returning":
            p.update({"status": "available", "target": None})

    def _arrive_responder(self, r):
        r["target"] = None
        if r["status"] == "returning" or not r["mission"]:
            r["status"] = "idle"
            if r["mode"] == "travelling":
                r["s_km"], _ = CORRIDOR.project(r["lat"], r["lng"])
            return
        case = self.case(r["mission"]["case_id"])
        if r["status"] == "to_scene":
            r["status"] = "at_scene"
            amb = self.ambulance(case["ambulance_id"])
            lead = eta_min(amb["lat"], amb["lng"], case["lat"], case["lng"]) if case["status"] == "to_scene" else 0.0
            case["responder_lead_min"] = round(lead, 1) if lead > 0 else None
            case["responder_arrival_sim_min"] = self._now()
            self._event(case, f"{r['name']} reached the scene"
                              + (f", ~{lead:.0f} min before the ambulance." if lead > 0 else "."))
        elif r["status"] == "to_facility":
            r["status"] = "at_facility"
            self._event(case, f"{r['name']} reached {self.hospital(case['hospital_id'])['name']} "
                              "to help receive the patient.")

    # ================= views =================
    def metrics(self):
        assigned = [c for c in self.cases if c["hospital_id"] and c["source"] != "booking"]
        saved = [c["minutes_saved"] for c in assigned]
        avoided = [c for c in assigned if c["minutes_saved"] > 0]
        acks = [p for p in self.police_alerts if p["ack_sim_min"] is not None]
        alerts = [a for c in self.cases for a in c["responder_alerts"]]
        leads = [c["responder_lead_min"] for c in self.cases if c["responder_lead_min"]]
        return {
            "cases": len(self.cases),
            "sos": len([c for c in self.cases if c["source"] == "sos"]),
            "highway": len([c for c in self.cases if c["zone"] == "highway"]),
            "matched": len(assigned),
            "referrals_avoided": len(avoided),
            "avg_minutes_saved": round(sum(saved) / len(saved), 1) if saved else 0.0,
            "police_alerts": len(self.police_alerts),
            "avg_police_ack_min": round(sum(p["ack_sim_min"] - p["created_sim_min"] for p in acks) / len(acks), 1) if acks else None,
            "responder_alerts": len(alerts),
            "responder_accepts": len([a for a in alerts if a["status"] == "accepted"]),
            "responders_first": len(leads),
            "avg_responder_lead_min": round(sum(leads) / len(leads), 1) if leads else None,
            "false_alarms": len([c for c in self.cases if c["status"] == "cancelled"]),
            "break_glass_opens": len(self.audit.entries),
            "audit_valid": self.audit.verify()["valid"],
        }

    def snapshot(self):
        return {
            "sim_min": self._now(),
            "hospitals": self.hospitals,
            "ambulances": self.ambulances,
            "patrols": self.patrols,
            "responders": self.responders,
            "cases": self.cases,
            "police_alerts": self.police_alerts,
            "user": self.user,
            "metrics": self.metrics(),
            "case_types": {k: v["label"] for k, v in config.CASE_TYPES.items()},
            "severities": config.SEVERITIES,
            "speed_kmh": round(config.CITY_AVG_SPEED_KMH * config.AMBULANCE_SPEED_FACTOR, 2),
            "highway_speed_kmh": config.HIGHWAY_AMBULANCE_SPEED_KMH,
            "city_center": config.CITY_CENTER,
            "city_radius_km": config.CITY_RADIUS_KM,
            "road_factor": config.ROAD_DISTANCE_FACTOR,
            "referral_delay_min": config.REFERRAL_DELAY_MIN,
            "responder_trigger_min": config.RESPONDER_TRIGGER_MIN,
            "corridor": {"name": HIGHWAY_NAME, "path": CORRIDOR.path, "length_km": round(CORRIDOR.length, 1)},
            "fare": config.FARE,
        }


state = State()
