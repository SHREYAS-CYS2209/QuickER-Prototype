"""Demo settings. Every number here is an ASSUMPTION for the prototype, not measured data."""

# ---------- speeds ----------
# Bengaluru average road speed in 2025 was about 16.6 km/h (TomTom Traffic Index 2025).
# An ambulance with siren is assumed to move ~1.3x faster than general traffic.
CITY_AVG_SPEED_KMH = 16.6
AMBULANCE_SPEED_FACTOR = 1.3
# On the expressway (speed limit 100 km/h) we assume an average of 60 km/h for an ambulance
# and 70 km/h for a responder already driving on the highway.
HIGHWAY_AMBULANCE_SPEED_KMH = 60
HIGHWAY_RESPONDER_SPEED_KMH = 70
# A responder in the city drives at normal traffic speed (no siren).
CITY_RESPONDER_SPEED_KMH = CITY_AVG_SPEED_KMH

# Points within this radius of the city centre use city speeds; outside it, highway speeds.
CITY_CENTER = (12.9716, 77.5946)
CITY_RADIUS_KM = 22

# Straight-line distance x this factor ~= road distance (no maps API in the prototype).
ROAD_DISTANCE_FACTOR = 1.35

# ---------- hospital matching ----------
# Assumed delay when a patient reaches a hospital that cannot treat them.
REFERRAL_DELAY_MIN = 30
PENALTY_NOT_DESIGNATED_MIN = 5   # not empanelled for the cashless scheme
PENALTY_LAST_BED_MIN = 3         # only one suitable bed left
GOLDEN_HOUR_MIN = 60             # if proper care is further than this, suggest stabilising first

# ---------- Good Samaritan responders ----------
RESPONDER_TRIGGER_MIN = 10       # alert doctors/nurses only if the ambulance is more than 10 min away
RESPONDER_ALERT_BATCH = 3        # alert this many at a time (acceptance rates are low)
RESPONDER_ESCALATE_MIN = 2       # if nobody accepts in 2 simulated minutes, alert the next batch
UTURN_PENALTY_KM = 8             # expressway is access-controlled: wrong side / ahead of crash = detour
RESPONDER_SEVERITIES = {"critical", "high"}
FACILITY_HELP_TIERS = {"PHC", "CHC"}   # alert a responder to help receive the patient at small centres

# ---------- demo clock ----------
SIM_SPEEDUP = 20                 # 1 real second = 20 simulated seconds
TICK_SECONDS = 1.0

# Severities that trigger a traffic-police route alert.
POLICE_ALERT_SEVERITIES = {"critical", "high"}

# ---------- non-emergency booking fare (assumed tariff, shown upfront) ----------
FARE = {"BLS": {"base": 500, "per_km": 20}, "ALS": {"base": 1500, "per_km": 35}}

# Case type -> capability a hospital must have.
CASE_TYPES = {
    "major_trauma": {"label": "Major trauma (road crash, multiple injuries)", "needs": "trauma"},
    "head_injury": {"label": "Head injury", "needs": "neuro"},
    "cardiac": {"label": "Chest pain / cardiac", "needs": "cardiac"},
    "burns": {"label": "Burns", "needs": "burns"},
    "fracture": {"label": "Fracture (limb)", "needs": "ortho"},
    "minor": {"label": "Minor injury / transfer", "needs": "general"},
}
SEVERITIES = ["critical", "high", "medium", "low"]

# SOS triage: "what happened" -> likely case type
SOS_WHAT = {
    "crash": ("major_trauma", "Road crash"),
    "chest": ("cardiac", "Chest pain / collapse"),
    "burns": ("burns", "Burns / fire"),
    "fall": ("fracture", "Fall / possible fracture"),
    "other": ("minor", "Other emergency"),
}
