"""Distances, travel times and the expressway corridor. No maps API: straight lines x a road factor."""
import json
import math
from pathlib import Path

from . import config


def haversine_km(lat1, lng1, lat2, lng2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def road_km(lat1, lng1, lat2, lng2):
    return haversine_km(lat1, lng1, lat2, lng2) * config.ROAD_DISTANCE_FACTOR


def dist_from_center(lat, lng):
    return haversine_km(lat, lng, *config.CITY_CENTER)


def in_city(lat, lng):
    return dist_from_center(lat, lng) <= config.CITY_RADIUS_KM


SPEEDS = {
    # kind: (city km/h, highway km/h)
    "ambulance": (config.CITY_AVG_SPEED_KMH * config.AMBULANCE_SPEED_FACTOR, config.HIGHWAY_AMBULANCE_SPEED_KMH),
    "responder": (config.CITY_RESPONDER_SPEED_KMH, config.HIGHWAY_RESPONDER_SPEED_KMH),
}


def speed_at(lat, lng, kind="ambulance"):
    city, hwy = SPEEDS[kind]
    return city if in_city(lat, lng) else hwy


def eta_min(lat1, lng1, lat2, lng2, kind="ambulance"):
    """Travel time in minutes. The part of the trip inside the city is slow; the rest is highway speed."""
    city, hwy = SPEEDS[kind]
    d = road_km(lat1, lng1, lat2, lng2)
    a_in, b_in = in_city(lat1, lng1), in_city(lat2, lng2)
    if a_in and b_in:
        return d / city * 60
    city_km = 0.0
    for (la, ln), inside in (((lat1, lng1), a_in), ((lat2, lng2), b_in)):
        if inside:
            city_km += max(0.0, config.CITY_RADIUS_KM - dist_from_center(la, ln)) * config.ROAD_DISTANCE_FACTOR
    city_km = min(city_km, d)
    return (city_km / city + (d - city_km) / hwy) * 60


class Corridor:
    """The expressway as a polyline. Position along it is 's' in km from the Bengaluru end."""

    def __init__(self, path):
        self.path = path
        self.cum = [0.0]
        for (a, b), (c, d) in zip(path, path[1:]):
            self.cum.append(self.cum[-1] + haversine_km(a, b, c, d))
        self.length = self.cum[-1]

    def point_at(self, s):
        s = max(0.0, min(self.length, s))
        for i in range(len(self.path) - 1):
            if s <= self.cum[i + 1]:
                seg = self.cum[i + 1] - self.cum[i] or 1e-9
                f = (s - self.cum[i]) / seg
                (a, b), (c, d) = self.path[i], self.path[i + 1]
                return a + (c - a) * f, b + (d - b) * f
        return tuple(self.path[-1])

    def project(self, lat, lng):
        """Return (s_km, distance_km_from_corridor) for the closest point on the corridor."""
        best = (0.0, float("inf"))
        for i in range(len(self.path) - 1):
            (a, b), (c, d) = self.path[i], self.path[i + 1]
            # project in a local flat approximation (fine at this scale)
            kx = math.cos(math.radians(a)) * 111.32
            ky = 110.57
            px, py = (lng - b) * kx, (lat - a) * ky
            vx, vy = (d - b) * kx, (c - a) * ky
            vv = vx * vx + vy * vy or 1e-9
            t = max(0.0, min(1.0, (px * vx + py * vy) / vv))
            dx, dy = px - vx * t, py - vy * t
            dist = math.hypot(dx, dy)
            if dist < best[1]:
                best = (self.cum[i] + t * (self.cum[i + 1] - self.cum[i]), dist)
        return best


_hw = json.loads((Path(__file__).parent / "data" / "highway.json").read_text(encoding="utf-8"))
CORRIDOR = Corridor(_hw["path"])
HIGHWAY_NAME = _hw["name"]
PATROLS = _hw["patrols"]


def on_highway(lat, lng, max_km=3.0):
    """A point counts as 'on the expressway' if it is outside the city and within 3 km of the corridor."""
    if in_city(lat, lng):
        return False
    return CORRIDOR.project(lat, lng)[1] <= max_km
