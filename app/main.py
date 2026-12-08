"""QuickER prototype server.

Run from the prototype folder:
    python -m uvicorn app.main:app --reload
Then open http://127.0.0.1:8000
"""
import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import config
from .state import state

STATIC = Path(__file__).parent / "static"


async def _ticker():
    while True:
        await asyncio.sleep(config.TICK_SECONDS)
        state.tick()


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(_ticker())
    yield
    task.cancel()


app = FastAPI(title="QuickER prototype", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


def _guard(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except KeyError as e:
        raise HTTPException(404, f"Not found: {e}")
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---------- pages ----------
PAGES = {"ambulance", "hospital", "police", "audit", "user", "responder"}


@app.get("/")
async def page_index():
    return FileResponse(STATIC / "index.html")


@app.get("/{page}")
async def page(page: str):
    if page not in PAGES:
        raise HTTPException(404)
    return FileResponse(STATIC / f"{page}.html")


# ---------- request bodies ----------
class NewCase(BaseModel):
    lat: float
    lng: float
    label: str = ""
    severity: str = "high"
    direction: int = 1


class SOS(BaseModel):
    lat: float
    lng: float
    who: str = "me"
    conscious: str = "unknown"
    bleeding: str = "no"
    what: str = "crash"
    anonymous: bool = False
    direction: int = 1
    label: str = ""


class Booking(BaseModel):
    lat: float
    lng: float
    vehicle: str = "BLS"
    hospital_id: str
    label: str = ""


class Assess(BaseModel):
    case_type: str
    severity: str
    patient_qr: Optional[str] = None


class Assign(BaseModel):
    hospital_id: str


class Beds(BaseModel):
    beds_general: Optional[int] = None
    beds_icu: Optional[int] = None
    doctor_now: Optional[bool] = None


class PoliceStatus(BaseModel):
    status: str


class BreakGlass(BaseModel):
    doctor_id: str
    reason: str


class Duty(BaseModel):
    on_duty: bool


class Report(BaseModel):
    checklist: List[str] = []
    vitals: Dict[str, str] = {}
    notes: str = ""


# ---------- API (async so the simulation and requests never run at the same time) ----------
@app.get("/api/state")
async def api_state():
    return state.snapshot()


@app.post("/api/cases")
async def api_new_case(body: NewCase):
    return _guard(state.create_case, body.lat, body.lng, body.label, body.severity, body.direction)


@app.post("/api/sos")
async def api_sos(body: SOS):
    return _guard(state.sos, body.lat, body.lng, body.who, body.conscious, body.bleeding, body.what,
                  body.anonymous, body.direction, body.label)


@app.post("/api/book")
async def api_book(body: Booking):
    return _guard(state.book, body.lat, body.lng, body.vehicle, body.hospital_id, body.label)


@app.post("/api/cases/{cid}/cancel")
async def api_cancel(cid: str):
    return _guard(state.cancel, cid)


@app.post("/api/cases/{cid}/recommend")
async def api_recommend(cid: str, body: Assess):
    return _guard(state.recommend_for, cid, body.case_type, body.severity, body.patient_qr)


@app.post("/api/cases/{cid}/assign")
async def api_assign(cid: str, body: Assign):
    return _guard(state.assign, cid, body.hospital_id)


@app.post("/api/cases/{cid}/skip-to-scene")
async def api_skip(cid: str):
    _guard(state.skip_to_scene, cid)
    return {"ok": True}


@app.post("/api/cases/{cid}/ack")
async def api_ack(cid: str):
    return _guard(state.hospital_ack, cid)


@app.post("/api/cases/{cid}/break-glass")
async def api_break_glass(cid: str, body: BreakGlass):
    return _guard(state.break_glass, cid, body.doctor_id, body.reason)


@app.post("/api/hospitals/{hid}/beds")
async def api_beds(hid: str, body: Beds):
    return _guard(state.update_beds, hid, body.beds_general, body.beds_icu, body.doctor_now)


@app.post("/api/police/{alert_id}")
async def api_police(alert_id: str, body: PoliceStatus):
    return _guard(state.police_update, alert_id, body.status)


@app.post("/api/responders/{rid}/duty")
async def api_duty(rid: str, body: Duty):
    return _guard(state.responder_duty, rid, body.on_duty)


@app.post("/api/responders/{rid}/accept/{cid}")
async def api_accept(rid: str, cid: str):
    return _guard(state.responder_accept, rid, cid)


@app.post("/api/responders/{rid}/decline/{cid}")
async def api_decline(rid: str, cid: str):
    return _guard(state.responder_decline, rid, cid)


@app.post("/api/responders/{rid}/report")
async def api_report(rid: str, body: Report):
    return _guard(state.responder_report, rid, body.checklist, body.vitals, body.notes)


@app.post("/api/responders/{rid}/handover")
async def api_handover(rid: str):
    return _guard(state.responder_handover, rid)


@app.get("/api/audit")
async def api_audit():
    return {"entries": state.audit.entries, "verify": state.audit.verify()}


@app.post("/api/audit/tamper-demo")
async def api_tamper():
    """Demo only: secretly edit the first log entry to show the chain catches it."""
    if not state.audit.entries:
        raise HTTPException(400, "Open an emergency card first so the log has an entry")
    state.audit.entries[0]["reason"] = "(edited by an attacker)"
    return state.audit.verify()


@app.post("/api/reset")
async def api_reset():
    state.reset()
    return {"ok": True}
