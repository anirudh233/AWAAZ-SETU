"""Builds gazetteer/varanasi.json: every named place in Varanasi from OpenStreetMap, for offline
location search (no internet or API key needed when the app runs).

    python tools/build_gazetteer.py [overpass.json]

1. Downloads all named OSM features in the Varanasi bounding box (Overpass API), unless a saved
   Overpass JSON file is given.
2. Looks up well-known areas and landmarks that OSM lacks or names differently, using Nominatim
   (1 request per second, per its usage policy).
3. Tags every place with its area (the nearest mohalla / locality) and works out a centre for each
   PIN code from the addresses in OSM.

Data © OpenStreetMap contributors, ODbL. The app credits OSM on its maps.
"""

import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request

BBOX = (25.22, 82.88, 25.42, 83.10)  # south, west, north, east: Varanasi city and outskirts
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gazetteer", "varanasi.json")
UA = "AwaazSetu-prototype/1.0 (civic complaint demo; gazetteer build)"
OVERPASS = ["https://overpass.kumi.systems/api/interpreter", "https://overpass-api.de/api/interpreter",
            "https://overpass.private.coffee/api/interpreter"]

# Well-known names residents use, looked up once on Nominatim: [query, kind, aliases].
WELL_KNOWN = [
    ["Godowlia Chowk, Varanasi", "area", ["godowlia", "godaulia", "godolia", "godowalia", "गोदौलिया", "गोदोलिया"]],
    ["Maidagin, Varanasi", "area", ["maidagin", "मैदागिन"]],
    ["Dashashwamedh Ghat, Varanasi", "ghat", ["dashashwamedh", "dasaswamedh", "dashaswamedh", "दशाश्वमेध"]],
    ["Manikarnika Ghat, Varanasi", "ghat", ["manikarnika", "मणिकर्णिका"]],
    ["Assi Ghat, Varanasi", "ghat", ["assi", "assi ghat", "अस्सी", "अस्सी घाट", "असी घाट"]],
    ["Harishchandra Ghat, Varanasi", "ghat", ["harishchandra ghat", "हरिश्चंद्र घाट"]],
    ["Kedar Ghat, Varanasi", "ghat", ["kedar ghat", "केदार घाट"]],
    ["Raj Ghat, Varanasi", "ghat", ["raj ghat", "राजघाट"]],
    ["Kashi Vishwanath Temple, Varanasi", "temple", ["vishwanath", "kashi vishwanath", "baba vishwanath", "विश्वनाथ", "काशी विश्वनाथ"]],
    ["Sankat Mochan Hanuman Temple, Varanasi", "temple", ["sankat mochan", "hanuman mandir", "hanuman temple", "संकट मोचन", "हनुमान मंदिर"]],
    ["Durga Mandir Durgakund, Varanasi", "temple", ["durga mandir", "durgakund", "durga kund", "दुर्गाकुंड", "दुर्गा मंदिर"]],
    ["Tulsi Manas Mandir, Varanasi", "temple", ["tulsi manas", "तुलसी मानस"]],
    ["Kaal Bhairav Temple, Varanasi", "temple", ["kaal bhairav", "kal bhairav", "काल भैरव"]],
    ["Banaras Hindu University, Varanasi", "campus", ["bhu", "banaras hindu university", "बीएचयू", "काशी हिंदू विश्वविद्यालय"]],
    ["BHU Main Gate, Lanka, Varanasi", "landmark", ["bhu gate", "lanka gate", "main gate", "बीएचयू गेट"]],
    ["Lanka, Varanasi", "area", ["lanka", "लंका"]],
    ["Varanasi Junction railway station", "station", ["cantt station", "varanasi junction", "cantt", "railway station", "कैंट स्टेशन", "कैंट"]],
    ["Banaras railway station Manduadih", "station", ["manduadih", "banaras station", "मंडुवाडीह"]],
    ["Varanasi City railway station", "station", ["city station", "सिटी स्टेशन"]],
    ["Sigra, Varanasi", "area", ["sigra", "सिगरा"]],
    ["Lahurabir, Varanasi", "area", ["lahurabir", "लहुराबीर"]],
    ["Chowk, Varanasi", "area", ["chowk", "चौक"]],
    ["Nadesar, Varanasi", "area", ["nadesar", "नदेसर"]],
    ["Pandeypur, Varanasi", "area", ["pandeypur", "पांडेयपुर"]],
    ["Shivpur, Varanasi", "area", ["shivpur", "शिवपुर"]],
    ["Sundarpur, Varanasi", "area", ["sundarpur", "सुंदरपुर"]],
    ["Bhelupur, Varanasi", "area", ["bhelupur", "भेलूपुर"]],
    ["Durgakund, Varanasi", "area", ["durgakund", "दुर्गाकुंड"]],
    ["Ravidas Gate, Varanasi", "landmark", ["ravidas gate", "रविदास गेट"]],
    ["Rathyatra, Varanasi", "area", ["rathyatra", "rath yatra", "रथयात्रा"]],
    ["Mahmoorganj, Varanasi", "area", ["mahmoorganj", "mahmurganj", "महमूरगंज"]],
    ["Maldahiya, Varanasi", "area", ["maldahiya", "मलदहिया"]],
    ["Orderly Bazaar, Varanasi", "area", ["orderly bazaar", "ऑर्डरली बाजार"]],
    ["Kachahari, Varanasi", "area", ["kachahari", "kachehri", "kutchery", "कचहरी"]],
    ["Teliabagh, Varanasi", "area", ["teliabagh", "teliyabagh", "तेलियाबाग"]],
    ["Shivala, Varanasi", "area", ["shivala", "शिवाला"]],
    ["Sonarpura, Varanasi", "area", ["sonarpura", "सोनारपुरा"]],
    ["Bengali Tola, Varanasi", "area", ["bengali tola", "बंगाली टोला"]],
    ["Kabir Chaura, Varanasi", "area", ["kabir chaura", "कबीरचौरा"]],
    ["Ramnagar, Varanasi", "area", ["ramnagar", "रामनगर"]],
    ["Sarnath, Varanasi", "area", ["sarnath", "सारनाथ"]],
    ["Chetganj, Varanasi", "area", ["chetganj", "चेतगंज"]],
    ["Nai Sadak, Varanasi", "area", ["nai sadak", "nai sarak", "नई सड़क"]],
    ["Luxa, Varanasi", "area", ["luxa", "laksa", "लक्सा"]],
    ["Bhojubir, Varanasi", "area", ["bhojubir", "भोजूबीर"]],
    ["Ardali Bazar, Varanasi", "area", ["ardali bazar", "अर्दली बाजार"]],
    ["Paharia, Varanasi", "area", ["paharia", "pahadiya", "पहड़िया"]],
    ["Lohta, Varanasi", "area", ["lohta", "लोहता"]],
    ["Manduadih, Varanasi", "area", ["manduadih", "मंडुवाडीह"]],
    ["Chitaipur, Varanasi", "area", ["chitaipur", "चितईपुर"]],
    ["Susuwahi, Varanasi", "area", ["susuwahi", "सुसुवाही"]],
    ["Nagwa, Varanasi", "area", ["nagwa", "नगवा"]],
    ["Bhadaini, Varanasi", "area", ["bhadaini", "भदैनी"]],
    ["Gadaulia, Varanasi", "area", ["gadaulia"]],
    ["Dashashwamedh, Varanasi", "area", ["dashashwamedh area"]],
    ["Kamachha, Varanasi", "area", ["kamachha", "कमच्छा"]],
    ["Jaitpura, Varanasi", "area", ["jaitpura", "जैतपुरा"]],
    ["Adampura, Varanasi", "area", ["adampura", "आदमपुरा"]],
    ["Pandeyhaveli, Varanasi", "area", ["pandey haveli", "पांडेय हवेली"]],
    ["Lanka Police Station, Varanasi", "landmark", ["lanka thana", "लंका थाना"]],
    ["Godowlia Crossing, Varanasi", "landmark", ["godowlia crossing", "godowlia chauraha", "गोदौलिया चौराहा"]],
]
LOCALITY = {"suburb", "neighbourhood", "quarter", "locality", "village", "hamlet", "town"}


def get(url, data=None, timeout=300):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def overpass():
    q = f'[out:json][timeout:180];(nwr["name"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]}););out center tags;'
    for url in OVERPASS:
        try:
            print(f"Overpass: {url}")
            return get(url, urllib.parse.urlencode({"data": q}).encode())
        except Exception as e:  # noqa: BLE001
            print(f"  failed: {e}")
    raise SystemExit("All Overpass servers failed; try again later or pass a saved file.")


def kind_of(t):
    if t.get("place") in LOCALITY: return "area"
    if "ghat" in t.get("name", "").lower() or t.get("man_made") == "ghat": return "ghat"
    a = t.get("amenity")
    if a == "place_of_worship" or t.get("building") in ("temple", "mosque", "church"): return "temple"
    if a in ("hospital", "clinic", "doctors"): return "hospital"
    if a in ("school", "college", "university", "prep_school", "kindergarten"): return "school"
    if a in ("police", "post_office", "townhall", "bank", "fuel", "marketplace", "bus_station", "cinema"): return a
    if t.get("railway") in ("station", "halt") or t.get("public_transport") == "station": return "station"
    if "highway" in t: return "road"
    if "tourism" in t or "historic" in t: return "landmark"
    if "shop" in t or a in ("restaurant", "cafe", "fast_food"): return "shop"
    if "leisure" in t: return "park"
    return "place"


def skeleton(name):
    """Consonant sound of a romanised name: 'Kamachha' and 'Kamchchha' both give 'kmc'."""
    s = re.sub(r"[^a-z]", "", name.lower()).replace("w", "v").replace("ph", "f")
    s = re.sub(r"[aeiouyh]", "", s)
    return re.sub(r"(.)\1+", r"\1", s)


def dist(a, b):  # metres, equirectangular (fine at city scale)
    x = math.radians(b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    y = math.radians(b[0] - a[0])
    return 6371000 * math.hypot(x, y)


def main():
    raw = json.load(open(sys.argv[1], encoding="utf-8")) if len(sys.argv) > 1 else overpass()
    places, pins = [], {}
    for e in raw["elements"]:
        t = e.get("tags", {})
        lat = e.get("lat") or e.get("center", {}).get("lat")
        lng = e.get("lon") or e.get("center", {}).get("lon")
        if lat is None or not t.get("name"): continue
        if t.get("place") in ("city", "state", "district", "county", "plot"): continue
        names = [t["name"]] + [t[k] for k in ("name:en", "name:hi", "alt_name", "old_name", "official_name", "short_name") if t.get(k)]
        names = list(dict.fromkeys(n.strip() for v in names for n in v.split(";") if n.strip()))
        places.append({"n": names[0], "a": names[1:], "lat": round(lat, 5), "lng": round(lng, 5), "k": kind_of(t)})
        if t.get("addr:postcode", "").startswith("221"): pins.setdefault(t["addr:postcode"][:6], []).append((lat, lng))
    print(f"OSM: {len(places)} named places")

    cache_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nominatim_cache.json")
    cache = json.load(open(cache_file, encoding="utf-8")) if os.path.exists(cache_file) else {}
    unmatched = []
    for query, kind, aliases in WELL_KNOWN:
        if query not in cache:
            url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
                {"q": query, "format": "json", "limit": 1, "countrycodes": "in", "viewbox": f"{BBOX[1]},{BBOX[2]},{BBOX[3]},{BBOX[0]}", "bounded": 1})
            try:
                cache[query] = get(url, timeout=30)
            except Exception as e:  # noqa: BLE001
                print(f"  {query}: {e}"); continue
            time.sleep(1.2)  # Nominatim usage policy: at most 1 request per second
        hit = cache[query]
        if not hit: unmatched.append((query, kind, aliases)); continue
        name = query.split(",")[0]
        places.append({"n": name, "a": aliases, "lat": round(float(hit[0]["lat"]), 5), "lng": round(float(hit[0]["lon"]), 5), "k": kind, "w": 1})
    json.dump(cache, open(cache_file, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    # Names Nominatim didn't know often exist in OSM under another spelling (Nagwa = "Nagva Lanka",
    # Kamachha = "Kamchchha"): attach the residents' spellings to the entry with the same sound.
    for query, kind, aliases in unmatched:
        # One-word names match an area/ghat/landmark's first word; longer names must match whole.
        words = query.split(",")[0].split()
        want = skeleton(" ".join(words))
        same = (lambda p: skeleton(p["n"].split()[0]) == want) if len(words) == 1 else (lambda p: skeleton(p["n"]) == want)
        match = len(want) >= 3 and next((p for p in places if p["k"] in ("area", "ghat", "landmark", "temple") and p["n"].split() and same(p)), None)
        if match: match["a"] = list(dict.fromkeys(match["a"] + aliases)); print(f"  {query} -> {match['n']}")
        else: print(f"  not found: {query}")
    print(f"with well-known names: {len(places)}")

    # Merge duplicates: same name within 300 m (a road is often many OSM segments).
    merged = []
    key = lambda p: re.sub(r"[^\w]+", " ", p["n"].lower()).strip()
    for p in sorted(places, key=lambda p: -p.get("w", 0)):
        same = next((m for m in merged if key(m) == key(p) and dist((m["lat"], m["lng"]), (p["lat"], p["lng"])) < 300), None)
        if same: same["a"] = list(dict.fromkeys(same["a"] + p["a"]))
        else: merged.append(p)

    areas = [p for p in merged if p["k"] == "area"]
    for p in merged:
        if p["k"] == "area": p["ar"] = p["n"]; continue
        near = min(areas, key=lambda a: dist((a["lat"], a["lng"]), (p["lat"], p["lng"])), default=None)
        if near and dist((near["lat"], near["lng"]), (p["lat"], p["lng"])) < 2500: p["ar"] = near["n"]
    pincodes = {}
    for pin, pts in pins.items():
        if len(pts) < 3: continue
        lat = sorted(x[0] for x in pts)[len(pts) // 2]; lng = sorted(x[1] for x in pts)[len(pts) // 2]
        near = min(areas, key=lambda a: dist((a["lat"], a["lng"]), (lat, lng)))
        pincodes[pin] = {"lat": round(lat, 5), "lng": round(lng, 5), "area": near["n"]}

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    out = {"source": "OpenStreetMap contributors (ODbL), via Overpass and Nominatim", "built": time.strftime("%Y-%m-%d"),
           "bbox": BBOX, "places": merged, "pincodes": pincodes}
    with open(OUT, "w", encoding="utf-8") as f: json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Wrote {OUT}: {len(merged)} places, {len(areas)} areas, {len(pincodes)} PIN codes, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
