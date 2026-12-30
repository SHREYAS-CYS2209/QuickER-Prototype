# QuickER prototype

**112 gets the ambulance to the patient. QuickER gets the patient to the right hospital the first time.**

Bengaluru + Bengaluru–Mysuru Expressway demo with mock data. Python (FastAPI) backend, plain HTML/JS screens with a Leaflet map.

## Watch the explainer
[QuickER in 3.5 minutes (video)](video/QuickER-explainer.mp4): animated scenarios, using mock data.

## Run it

**Windows:** double-click `run.bat`, then open http://127.0.0.1:8000

**Manual:**
```bash
python -m venv .venv
.venv\Scripts\activate        # Windows  (Mac/Linux: source .venv/bin/activate)
pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```
Needs Python 3.9+. Internet is only needed for the map background (OpenStreetMap tiles); the map library is bundled.

## Host it online (Render)
1. Sign in at https://render.com with GitHub and give it access to this repo.
2. **New > Blueprint**, pick this repo, then apply. Settings come from `render.yaml`.
3. Open the `onrender.com` link that Render shows.

Limits of this demo hosting:
- Anyone with the link can use every screen, including reset. There is no login, so keep mock data only.
- Everyone shares one demo state.
- The free plan sleeps when idle: open the link a few minutes before a demo. State resets on sleep, restart or redeploy.

## Screens
| URL | Who | What it does |
|---|---|---|
| `/` | Judges / overview | Live map + metrics + two demo scripts (city SOS, expressway crash) |
| `/user` | Common man | SOS (hold 2 s, 3-tap triage, anonymous bystander mode, cancel false alarm) or Uber-style booking with upfront fare; live tracking, first-aid tips |
| `/responder?r=R01` | Verified doctor / nurse (Good Samaritan) | On-duty toggle, alarm when an emergency is near and the ambulance is far, accept, checklist + vitals report, hand over, legal protection, Rah-Veer log |
| `/ambulance` | Ambulance crew | New 112 case → nearest free ambulance goes → assess at scene → QuickER ranks hospitals → pre-alert |
| `/hospital?h=H03` | Hospital ER | Update free beds, see incoming patients with live ETA, acknowledge, break-glass emergency card |
| `/police` | Traffic control room | Route alerts for critical/high cases, mark clearing / cleared |
| `/audit` | Anyone | Hash-chained log of every emergency-card access + tamper demo |

## UI notes
- Works on phone and desktop widths. SOS can be held with mouse, touch or keyboard (Space / Enter).
- Icons are inline SVG in `app/static/common.js`; colours are variables at the top of `style.css`.
- Map markers differ by symbol as well as colour. Light theme only.

## Demo scripts
The Overview page (`/`) has two step-by-step scripts: a city SOS and an expressway crash.

### Original 2-minute ambulance demo
1. Open `/ambulance`, click the map near **HSR Layout**, create the case.
2. Press **Demo: skip to scene**. Choose **Head injury**, **critical**, QR **QR-1003**. Click **Ask QuickER**.
3. Show: the nearest hospital (HSR Layout Nursing Home) can't treat it, and the **~minutes saved** number. Click **Go here & pre-alert**.
4. Open `/hospital?h=H03`: alert appears. **Acknowledge**, then **Emergency card (break glass)** with a doctor ID and reason. Patient is on blood thinners, which matters for a head injury.
5. Open `/police`: mark **clearing** then **cleared**.
6. Open `/audit`: the access is logged. Click **secretly edit entry #0** and the chain shows tampering.
7. Back on `/`: metrics have updated.

## Good Samaritan responders (`app/state.py`)
- Alarm only for critical/high cases when the ambulance is more than 10 min away, and only to verified, on-duty responders who can get there sooner.
- 3 at a time (acceptance rates are low in real apps); if nobody accepts in 2 min, the next 3 are alerted. First to accept gets it.
- On the expressway (access-controlled), a responder on the same side and behind the crash is preferred; others get a U-turn penalty.
- When the patient goes to a small PHC/CHC, a nearby verified doctor can be woken to help receive the patient there.

## Highway mode
- Bengaluru–Mysuru Expressway (approximate path) with NHAI toll-plaza ambulances (Sheshagirihalli, Gananguru), 2 highway patrols, PHC/CHC/district/medical-college facilities.
- Facilities marked "no doctor on duty now" are skipped. If proper care is over 60 min away, QuickER suggests stabilising at the nearest facility with a doctor first.
- Every expressway case also sends highway patrol to block the lane (protects helpers from secondary crashes).

## How matching works (`app/matching.py`)
1. For each hospital: does it have the care this case needs (trauma / neuro / cardiac / burns / ortho)? Is an ICU bed free (critical) or a general bed (others)?
2. Rank the hospitals that pass by ETA, adding small penalties for "not a cashless-scheme hospital" (+5 min) and "last bed" (+3 min).
3. Compare with "just go to the nearest hospital": if the nearest can't treat, the time without QuickER is nearest ETA + referral delay (30 min, assumed) + transfer.
4. If no hospital can fully treat, go to the nearest one to stabilise.

## Assumptions (all in `app/config.py`, change freely)
- City ambulance speed = Bengaluru average 16.6 km/h (TomTom Traffic Index 2025) × 1.3; expressway 60 km/h; responders 16.6 km/h city / 70 km/h expressway
- Road distance = straight line × 1.35 (no maps API yet)
- Referral delay = 30 min
- Demo clock: 1 real second = 20 simulated seconds

## Not in this prototype (roadmap)
Real road routing (OSRM / Google), real ABHA/ABDM consent APIs, 112 (ERSS) and NHAI 1033 integration, real NMR / nursing-council verification, SMS fallback for no-network stretches, ALS intercept for BLS toll ambulances, teleconsult, logins.

## Folder layout
```
app/
  main.py        API + pages
  state.py       in-memory demo state, simulation, police + cashless logging
  matching.py    hospital ranking + minutes-saved estimate + golden-hour option
  geo.py         distances, city vs highway speeds, expressway corridor
  audit.py       SHA-256 hash-chained access log
  config.py      every assumption in one place
  data/          mock hospitals, ambulances, patients, responders, expressway path
  static/        HTML/JS/CSS screens
```
