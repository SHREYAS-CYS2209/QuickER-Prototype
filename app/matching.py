"""Hospital matching: pick the hospital that can actually treat the patient, not just the nearest one."""
from . import config
from .geo import eta_min, road_km


def check_hospital(h, case_type, severity):
    """Return (ok, reasons_not_ok)."""
    needs = config.CASE_TYPES[case_type]["needs"]
    problems = []
    if not h.get("doctor_now", True):
        problems.append("no doctor on duty now")
    if needs not in h["capabilities"]:
        problems.append(f"no {needs} care")
    if severity == "critical":
        if h["beds_icu"] < 1:
            problems.append("no ICU bed free")
    elif h["beds_general"] < 1:
        problems.append("no bed free")
    return (not problems), problems


def _row(h, lat, lng, case_type, severity):
    eta = eta_min(lat, lng, h["lat"], h["lng"])
    ok, problems = check_hospital(h, case_type, severity)
    score = eta
    notes = []
    if not h["designated"]:
        score += config.PENALTY_NOT_DESIGNATED_MIN
        notes.append("not a cashless-scheme hospital")
    bed_key = "beds_icu" if severity == "critical" else "beds_general"
    if h[bed_key] == 1:
        score += config.PENALTY_LAST_BED_MIN
        notes.append("last bed")
    return {
        "hospital_id": h["id"], "name": h["name"], "area": h["area"], "tier": h.get("tier", "Hospital"),
        "eta_min": round(eta, 1), "km": round(road_km(lat, lng, h["lat"], h["lng"]), 1),
        "eligible": ok, "problems": problems, "notes": notes, "score": round(score, 1),
        "designated": h["designated"], "doctor_now": h.get("doctor_now", True),
    }


def recommend(hospitals, lat, lng, case_type, severity):
    """Rank hospitals for a patient at (lat, lng).

    Returns the ranked list, QuickER's pick, the nearest hospital, an estimate of minutes saved versus
    'just go to the nearest hospital', and (for far-away critical cases) a golden-hour stabilise option.
    """
    rows = [_row(h, lat, lng, case_type, severity) for h in hospitals]
    eligible = sorted([r for r in rows if r["eligible"]], key=lambda r: r["score"])
    ineligible = sorted([r for r in rows if not r["eligible"]], key=lambda r: r["eta_min"])
    nearest = min(rows, key=lambda r: r["eta_min"])

    result = {"ranked": eligible + ineligible, "nearest": nearest, "pick": None, "minutes_saved": 0.0,
              "comparison": "", "stabilise_only": False, "stabilise_option": None}

    # Facilities that can at least stabilise: a doctor on duty and a free bed.
    can_stabilise = sorted([r for r in rows if r["doctor_now"] and
                            next(h for h in hospitals if h["id"] == r["hospital_id"])["beds_general"] > 0],
                           key=lambda r: r["eta_min"])

    if not eligible:
        result["pick"] = can_stabilise[0] if can_stabilise else nearest
        result["stabilise_only"] = True
        result["comparison"] = ("No hospital can fully treat this case right now. "
                                "Go to the nearest one with a doctor on duty to stabilise.")
        return result

    pick = eligible[0]
    result["pick"] = pick

    # Golden hour: if proper care is far, offer to stabilise at a much nearer facility with a doctor.
    if severity in ("critical", "high") and pick["eta_min"] > config.GOLDEN_HOUR_MIN:
        nearer = [r for r in can_stabilise if r["hospital_id"] != pick["hospital_id"] and r["eta_min"] < pick["eta_min"] / 2]
        if nearer:
            result["stabilise_option"] = nearer[0]

    if nearest["eligible"]:
        if nearest["hospital_id"] == pick["hospital_id"]:
            result["comparison"] = "The nearest hospital can treat this case. No re-referral expected."
        else:
            result["comparison"] = (f"The nearest hospital can also treat it; QuickER prefers {pick['name']} "
                                    f"({', '.join(nearest['notes']) or 'better fit'} at the nearest).")
        return result

    # The nearest hospital cannot treat: without QuickER the patient goes there first, then gets referred.
    nh = next(h for h in hospitals if h["id"] == nearest["hospital_id"])
    ph = next(h for h in hospitals if h["id"] == pick["hospital_id"])
    transfer = eta_min(nh["lat"], nh["lng"], ph["lat"], ph["lng"])
    without = nearest["eta_min"] + config.REFERRAL_DELAY_MIN + transfer
    saved = without - pick["eta_min"]
    result["minutes_saved"] = round(max(saved, 0.0), 1)
    result["without_quicker_min"] = round(without, 1)
    result["comparison"] = (f"Nearest facility ({nearest['name']}) has {', '.join(nearest['problems'])}. "
                            f"Going there first would take ~{without:.0f} min to reach proper care "
                            f"(incl. {config.REFERRAL_DELAY_MIN} min assumed referral delay). "
                            f"QuickER: ~{pick['eta_min']:.0f} min.")
    return result
