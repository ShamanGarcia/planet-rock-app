"""Planet Rock backend.

A dependency-free (stdlib only) HTTP server that:
  - Serves the frontend static files (so everything runs same-origin).
  - Exposes a small JSON REST API backed by a single db.json file on disk,
    which is the shared source of truth for every browser/device that talks
    to this server (this is what makes routes/votes/sends "dynamic" instead
    of being trapped in one browser's localStorage).
  - Accepts uploaded route photos (base64 data URLs) and serves them back
    from /uploads/<file>.

Run: python backend/server.py [port]
"""
import atexit
import base64
import gzip
import json
import mimetypes
import os
import re
import secrets
import shutil
import signal
import struct
import threading
import time
import uuid
import zlib
from collections import Counter
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from auth_util import hash_password, verify_password
from seed_data import build_seed_data

BACKEND_DIR = Path(__file__).resolve().parent
STATIC_DIR = BACKEND_DIR.parent
# DATA_DIR points at a Render persistent disk (or any mounted volume) when
# the DATA_DIR env var is set; falls back to a folder next to this file for
# local runs, where nothing needs to survive a restart anyway.
DATA_DIR = Path(os.environ.get("DATA_DIR") or (BACKEND_DIR / "data"))
UPLOADS_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "db.json"
MAX_GRADE = 12  # 12 is shown as "V11+"
# Rope grades are stored as an index into 5.7-, 5.7, 5.7+, ... 5.14+ (8 bases x 3
# modifiers). Mirrored in js/data/constants.js.
MAX_ROPE_GRADE = 23
DISCIPLINES = ("boulder", "rope")
ROPE_CLIMB_TYPES = ("top", "lead", "autobelay")
# Given to route setters so they can clear a wall before resetting it —
# intentionally a shared plain-text key, not a per-user permission system.
ROUTESETTER_KEY = "TEARDOWN"
# Same shared-key style, scoped to deleting a single route from the map.
DELETE_ROUTE_PASSWORD = "TAKEAWAY"
# Gates entering the Admin Controls section. Checked server-side (not just
# client-side) because /api/admin/users exposes real emails.
ADMIN_PASSWORD = "IAMANADMIN!"
# Shared delete-confirmation key for every destructive admin action.
ADMIN_DELETE_PASSWORD = "GETOUT!"
# Shared with hiring teams — password reset is blocked so one viewer can't
# lock out the next. Mirrored in js/views/auth.js.
DEMO_EMAIL = "demomatchbook@gmail.com"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

LOCK = threading.RLock()


def load_db():
    if DB_PATH.exists():
        with open(DB_PATH, "r", encoding="utf-8") as f:
            db = json.load(f)
        db.setdefault("routeMedia", [])
        db.setdefault("routeArchive", [])
        db.setdefault("messages", [])
        # ponytail: one-off — rebuild history for routes deleted before routeArchive
        # existed, from the snapshot each send kept. Only routes sent at least once
        # survive that way (no tags, estimate or position), and it assumes one gym.
        # Idempotent; delete once it has run in production.
        known = {r["id"] for r in db.get("routes", [])} | {a["id"] for a in db["routeArchive"]}
        gone = {}
        for e in db.get("climbingLog", []):
            if e["routeId"] not in known:
                gone.setdefault(e["routeId"], []).append(e)
        for route_id, entries in gone.items():
            s = entries[0].get("snapshot", {})
            db["routeArchive"].append({
                "id": route_id, "gymId": db["gyms"][0]["id"], "holdColor": s.get("holdColor"),
                "holdType": s.get("holdType"), "holdTypes": [s.get("holdType")], "wallSection": s.get("wallSection"),
                "mapX": None, "mapY": None, "officialGrade": s.get("officialGrade"), "communityGrade": None,
                "finishes": len(entries), "tagNames": [], "createdAt": min(e["completedAt"] for e in entries),
                "retiredAt": None, "backfilled": True,
            })
        if gone:
            _write_db_to_disk(db)
        for route in db.get("routes", []):
            route.pop("name", None)
        for entry in db.get("climbingLog", []):
            entry.get("snapshot", {}).pop("routeName", None)
        # ponytail: one-off — Arch was reset 2026-09-23, before reset times were
        # recorded. setdefault never overwrites a real reset; delete after 2026-09-30.
        for gym in db.get("gyms", []):
            if gym["id"] == "gym_annarbor":
                gym.setdefault("resets", {}).setdefault("arch", "2026-09-23T16:00:00+00:00")
        return db
    db = build_seed_data()
    db.setdefault("routeArchive", [])
    db.setdefault("messages", [])
    _write_db_to_disk(db)
    return db


def _atomic_write(text):
    tmp = DB_PATH.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, DB_PATH)


def _write_db_to_disk(db):
    _atomic_write(json.dumps(db))


# Every request handler that mutates DB runs inside `with LOCK` (see
# _dispatch) and calls save_db() at the end — but the actual disk write
# doesn't need to happen inside that critical section. A slow write (disk
# latency, a large file) would otherwise block every other concurrent
# user's request, reads included, for its whole duration.
#
# So save_db() just flags the DB as dirty (near-instant) and returns; a
# single background thread does the real write shortly after, off the
# request path. Tradeoff: on an unclean process kill (not a normal
# shutdown — see _flush_now/atexit/SIGTERM below, which all flush
# immediately), writes from the last _FLUSH_INTERVAL are lost rather than
# corrupted. For a small shared JSON file backing a friend-group gym app,
# that's the right side of the durability/latency trade.
_FLUSH_INTERVAL = 1.0
_dirty = threading.Event()
_flush_lock = threading.Lock()  # the background loop and shutdown can both call _flush_now


def save_db():
    _dirty.set()


def _flush_now():
    with _flush_lock:
        if not _dirty.is_set():
            return
        _dirty.clear()
        with LOCK:
            snapshot = json.dumps(DB)  # cheap, in-memory — the only part that needs the lock
        _atomic_write(snapshot)


def _flush_loop():
    while True:
        _dirty.wait()
        time.sleep(_FLUSH_INTERVAL)  # small debounce so a burst of writes coalesces
        _flush_now()


def _on_sigterm(signum, frame):
    raise SystemExit(0)  # unwinds normally so atexit (and _flush_now) still runs


DB = load_db()
threading.Thread(target=_flush_loop, daemon=True).start()
atexit.register(_flush_now)
signal.signal(signal.SIGTERM, _on_sigterm)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def uid(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def find(lst, **kwargs):
    for item in lst:
        if all(item.get(k) == v for k, v in kwargs.items()):
            return item
    return None


def find_user_by_email(email):
    email = (email or "").strip().lower()
    return next((u for u in DB["users"] if u["email"].lower() == email), None)


def public_user(user):
    return {k: v for k, v in user.items() if k != "password"}


# ===================== Domain helpers (all assume LOCK is held) =====================

def get_route(route_id):
    return find(DB["routes"], id=route_id)


def get_route_tag_details(route_id, current_user_id):
    joins = [rt for rt in DB["routeTags"] if rt["routeId"] == route_id]
    details = []
    for j in joins:
        tag = find(DB["tags"], id=j["tagId"])
        votes = [v for v in DB["tagVotes"] if v["routeId"] == route_id and v["tagId"] == j["tagId"]]
        score = sum(v["vote"] for v in votes)
        my_vote = next((v["vote"] for v in votes if v["userId"] == current_user_id), 0) if current_user_id else 0
        details.append({
            "tagId": j["tagId"], "name": tag["name"] if tag else "Unknown",
            "score": score, "myVote": my_vote, "votes": len(votes),
        })
    details.sort(key=lambda d: (-d["score"], d["name"]))
    return details


def get_community_grade(route_id):
    grades = [e["grade"] for e in DB["gradeEstimates"] if e["routeId"] == route_id]
    return sum(grades) / len(grades) if grades else None


def _clean_text(value, limit):
    return str(value or "").strip()[:limit]


def _clean_climb_types(value):
    if not isinstance(value, list):
        return []
    # Keep the canonical order and drop anything unknown or repeated.
    return [t for t in ROPE_CLIMB_TYPES if t in value]


def discipline_of(data):
    # Routes and log snapshots created before rope climbing have no discipline.
    return data.get("discipline") if data and data.get("discipline") in DISCIPLINES else "boulder"


def max_grade_for(discipline):
    return MAX_ROPE_GRADE if discipline == "rope" else MAX_GRADE


def get_grade_distribution(route_id):
    counts = [0] * (max_grade_for(discipline_of(get_route(route_id))) + 1)
    for e in DB["gradeEstimates"]:
        if e["routeId"] == route_id and e["grade"] < len(counts):
            counts[e["grade"]] += 1
    return counts


def get_route_finishes(route_id):
    return len([l for l in DB["climbingLog"] if l["routeId"] == route_id])


# Anyone with logPublic shows up here (not friends-only — this route-level
# list only reveals a name against a route that's already visible to everyone).
def get_route_senders(route_id):
    sender_ids = {l["userId"] for l in DB["climbingLog"] if l["routeId"] == route_id}
    return [{"id": u["id"], "name": u["name"], "accentColor": u.get("accentColor")} for u in DB["users"]
            if u["id"] in sender_ids and u["privacy"]["logPublic"]]


def get_user_send_count(user_id, route_id):
    return len([l for l in DB["climbingLog"] if l["userId"] == user_id and l["routeId"] == route_id])


def get_user_estimate(route_id, user_id):
    return find(DB["gradeEstimates"], routeId=route_id, userId=user_id)


def get_route_media_count(route_id):
    return len([m for m in DB["routeMedia"] if m["routeId"] == route_id])


def route_summary(route):
    return {
        **route,
        "communityGrade": get_community_grade(route["id"]),
        "finishes": get_route_finishes(route["id"]),
        "mediaCount": get_route_media_count(route["id"]),
    }


def get_log_entries(user_id):
    entries = [l for l in DB["climbingLog"] if l["userId"] == user_id]
    result = []
    for l in entries:
        route = get_route(l["routeId"])
        estimate = get_community_grade(l["routeId"]) if route else None
        top_tags = get_route_tag_details(l["routeId"], None)[:3] if route else []
        result.append({**l, "route": route, "estimatedGrade": estimate, "topTags": top_tags})
    result.sort(key=lambda e: e["completedAt"], reverse=True)
    return result


def entry_data(e):
    # Prefer the live route (so an edit — grade, hold type, ...) is
    # reflected everywhere it's already been logged; the snapshot is only
    # the fallback once a route is deleted and there's nothing live to read.
    return e["route"] or e["snapshot"]


def compute_user_stats(user_id):
    entries = get_log_entries(user_id)
    # Boulder and rope grades live on different scales, so every figure below is
    # computed per discipline. The top-level keys stay boulder-only so existing
    # clients keep working; the rope figures sit under "rope".
    stats = _compute_discipline_stats([e for e in entries if discipline_of(entry_data(e)) == "boulder"], "boulder")
    stats["rope"] = _compute_discipline_stats([e for e in entries if discipline_of(entry_data(e)) == "rope"], "rope")
    return stats


def _compute_discipline_stats(entries, discipline):
    max_grade = max_grade_for(discipline)
    total = len(entries)
    graded = [e for e in entries if entry_data(e).get("officialGrade") is not None]
    highest = max((entry_data(e)["officialGrade"] for e in graded), default=None)

    grade_dist = [0] * (max_grade + 1)
    for e in graded:
        grade_dist[min(entry_data(e)["officialGrade"], max_grade)] += 1

    hold_dist = Counter(entry_data(e).get("holdType") for e in entries if entry_data(e).get("holdType"))
    area_dist = Counter(entry_data(e).get("wallSection") for e in entries if entry_data(e).get("wallSection"))

    style_counts = Counter(t["name"] for e in entries for t in e["topTags"])
    style_dist = [{"name": k, "count": v} for k, v in style_counts.most_common()]
    favorite_style = style_dist[0]["name"] if style_dist else None

    est_buckets = [0] * (max_grade + 1)
    for e in entries:
        if e["estimatedGrade"] is not None:
            est_buckets[min(round(e["estimatedGrade"]), max_grade)] += 1

    favorite_hold_calc = hold_dist.most_common(1)[0][0] if hold_dist else None

    return {
        "totalClimbs": total, "highestGrade": highest, "gradeDistribution": grade_dist,
        "holdTypeDistribution": hold_dist, "areaDistribution": area_dist, "styleDistribution": style_dist,
        "favoriteStyleCalculated": favorite_style, "estGradeDistribution": est_buckets,
        "favoriteHoldTypeCalculated": favorite_hold_calc,
    }


def get_accepted_friend_ids(user_id):
    return {
        (f["friendUserId"] if f["userId"] == user_id else f["userId"]) for f in DB["friendships"]
        if f["status"] == "accepted" and user_id in (f["userId"], f["friendUserId"])
    }


def relationship(user_id, other_id):
    if other_id in get_accepted_friend_ids(user_id):
        return "accepted"
    if find(DB["friendships"], userId=user_id, friendUserId=other_id, status="pending"):
        return "outgoing"
    if find(DB["friendships"], userId=other_id, friendUserId=user_id, status="pending"):
        return "incoming"
    return "none"


IMAGE_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
VIDEO_EXT = {"video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-m4v": "m4v"}
# The browser already compresses photos and keeps anything over
# SHARED_MEDIA_LIMIT_BYTES / SHARED_VIDEO_LIMIT_BYTES (see constants.js)
# on-device instead of uploading it, so these are just a defensive backstop
# against a direct API call.
MAX_MEDIA_BYTES = 6 * 1024 * 1024
MAX_VIDEO_BYTES = 15 * 1024 * 1024
MAX_REQUEST_BYTES = 24 * 1024 * 1024  # a 15 MB video is ~20 MB as a base64 JSON body


def route_dir(route_id):
    d = UPLOADS_DIR / "routes" / route_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def save_route_media_file(route_id, data_url):
    """Saves a photo or video data URL into that route's own directory
    (uploads/routes/<routeId>/...) and returns (kind, url)."""
    m = re.match(r"^data:([\w./+-]+);base64,(.*)$", data_url, re.DOTALL)
    if not m:
        raise ValueError("Unrecognized file data.")
    mime, b64 = m.group(1), m.group(2)
    if mime in IMAGE_EXT:
        kind, ext = "photo", IMAGE_EXT[mime]
    elif mime in VIDEO_EXT:
        kind, ext = "video", VIDEO_EXT[mime]
    else:
        raise ValueError(f"Unsupported file type: {mime}")
    raw = base64.b64decode(b64)
    limit = MAX_VIDEO_BYTES if kind == "video" else MAX_MEDIA_BYTES
    if len(raw) > limit:
        raise ValueError(f"{'Photo' if kind == 'photo' else 'Video'} too large (max {limit // (1024 * 1024)}MB).")
    filename = f"{uuid.uuid4().hex}.{ext}"
    with open(route_dir(route_id) / filename, "wb") as f:
        f.write(raw)
    return kind, f"/uploads/routes/{route_id}/{filename}"


def add_route_media(route_id, user_id, kind, url, log_entry_id=None, visibility="public"):
    media = {
        "id": uid("media"), "routeId": route_id, "type": kind, "url": url,
        "uploadedBy": user_id, "logEntryId": log_entry_id, "visibility": visibility, "createdAt": now_iso(),
    }
    DB["routeMedia"].append(media)
    route = get_route(route_id)
    # A private upload must never leak into the route's public cover photo.
    if route is not None and not route.get("photoUrl") and kind == "photo" and visibility == "public":
        route["photoUrl"] = url
    return media


def get_route_media(route_id, viewer_id=None):
    items = [m for m in DB["routeMedia"] if m["routeId"] == route_id]
    # Private media is only visible to whoever uploaded it.
    visible = [m for m in items if m.get("visibility", "public") == "public" or m["uploadedBy"] == viewer_id]
    # Stable sort twice: newest-first within each group, then the viewer's
    # own private items pulled to the very front ("always listed first for
    # that user") without disturbing the newest-first order within each group.
    visible.sort(key=lambda m: m["createdAt"], reverse=True)
    visible.sort(key=lambda m: 0 if (m.get("visibility") == "private" and m["uploadedBy"] == viewer_id) else 1)
    out = []
    for m in visible:
        uploader = find(DB["users"], id=m["uploadedBy"])
        # likes/comments belong to the Reel, not the gallery payload
        out.append({**{k: v for k, v in m.items() if k not in ("likes", "comments")},
                    "uploadedByName": uploader["name"] if uploader else "Unknown"})
    return out


def route_known(route_id, user_id):
    """Media can still be attached to / listed for a climb that left the map (retired,
    or its wall was reset) as long as the viewer has it in their climbing log."""
    return bool(get_route(route_id)) or any(l["routeId"] == route_id and l["userId"] == user_id for l in DB["climbingLog"])


def drop_media(m):
    """Removes one upload: the record (with its likes and comments), the file and the poster."""
    for url in (m.get("url"), m.get("posterUrl")):
        if url and url.startswith("/uploads/"):
            (UPLOADS_DIR / url[len("/uploads/"):]).unlink(missing_ok=True)
    DB["routeMedia"].remove(m)


# ===================== Reel (public route videos) + messages =====================

def is_reel_video(m):
    return m["type"] == "video" and m.get("visibility", "public") == "public"


def reel_media(media_id):
    """A public video whose route still exists, or None."""
    m = find(DB["routeMedia"], id=media_id) if isinstance(media_id, str) else None
    return m if m and is_reel_video(m) and get_route(m["routeId"]) else None


def reel_item(m, viewer_id, with_pic=False):
    route = get_route(m["routeId"])
    uploader = find(DB["users"], id=m["uploadedBy"])
    likes = m.get("likes", [])
    return {
        "id": m["id"], "routeId": m["routeId"], "url": m["url"], "posterUrl": m.get("posterUrl"), "createdAt": m["createdAt"],
        # profile pictures are data URLs: a feed page sends each one once (see _reel_list), not per video
        "uploader": {"id": m["uploadedBy"], "name": uploader["name"] if uploader else "Unknown",
                     "accentColor": uploader.get("accentColor") if uploader else None,
                     **({"profilePicture": uploader.get("profilePicture")} if with_pic and uploader else {})},
        "route": {
            "id": route["id"], "gymId": route["gymId"], "active": bool(route.get("active", True)),
            "mapX": route["mapX"], "mapY": route["mapY"],
            "discipline": discipline_of(route), "officialGrade": route["officialGrade"],
            "holdColor": route["holdColor"], "wallSection": route.get("wallSection"),
            "routeTitle": route.get("routeTitle", ""),
        },
        "likeCount": len(likes), "liked": viewer_id in likes, "commentCount": len(m.get("comments", [])),
    }


def thread_between(a, b):
    return [m for m in DB["messages"] if {m["fromUserId"], m["toUserId"]} == {a, b}]


def qs_int(value, default, lo, hi):
    try:
        return min(hi, max(lo, int(value if value not in (None, "") else default)))
    except ValueError:
        raise ApiError(400, "Invalid number.")


# ===================== Chunked uploads =====================
# The browser compresses a photo/video, then sends it here in raw binary chunks
# (no base64), each retryable, and finally "completes" the upload to attach the
# file to a route. In-memory bookkeeping: a restart drops pending uploads and the
# client simply starts that file over.
UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024
UPLOAD_LIMITS = {"photo": 8 * 1024 * 1024, "video": 25 * 1024 * 1024}
UPLOAD_MAX_PENDING = 6  # per user
UPLOAD_STALE_SECONDS = 2 * 3600
PART_DIR = DATA_DIR / "uploads_tmp"  # beside, not inside, uploads/: partial files must never be served
UPLOADS = {}  # id -> {"userId", "kind", "size", "received", "path", "touched"}
shutil.rmtree(PART_DIR, ignore_errors=True)  # leftovers of an earlier run are unfinishable
PART_DIR.mkdir(parents=True, exist_ok=True)


def sniff_media(path):
    """(kind, ext) from the file's own first bytes — the declared type is never trusted."""
    with open(path, "rb") as f:
        head = f.read(16)
    if head[:3] == b"\xff\xd8\xff":
        return "photo", "jpg"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return "photo", "png"
    if head[:4] == b"GIF8":
        return "photo", "gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "photo", "webp"
    if head[4:8] == b"ftyp":
        return "video", "mov" if head[8:12] == b"qt  " else "mp4"
    if head[:4] == b"\x1aE\xdf\xa3":
        return "video", "webm"
    return None, None


def drop_upload(upload_id):
    up = UPLOADS.pop(upload_id, None)
    if up:
        Path(up["path"]).unlink(missing_ok=True)


def drop_stale_uploads():
    cutoff = time.time() - UPLOAD_STALE_SECONDS
    for upload_id in [i for i, u in UPLOADS.items() if u["touched"] < cutoff]:
        drop_upload(upload_id)


def purge_routes(route_ids):
    """Removes routes (and everything that directly references them — media
    files/dir, tag joins, tag votes, grade estimates). climbingLog entries
    are deliberately left alone; entry_data() falls back to their snapshot
    once get_route() can no longer find the route. A lean copy of each route goes
    to routeArchive first, so the gym's all-time stats survive resets."""
    tag_name = {t["id"]: t["name"] for t in DB["tags"]}
    for r in DB["routes"]:
        if r["id"] in route_ids:
            DB["routeArchive"].append({
                "id": r["id"], "gymId": r["gymId"], "holdColor": r["holdColor"], "holdType": r["holdType"],
                "holdTypes": r.get("holdTypes") or [r["holdType"]], "wallSection": r.get("wallSection"),
                "mapX": r["mapX"], "mapY": r["mapY"],
                "officialGrade": r["officialGrade"], "communityGrade": get_community_grade(r["id"]),
                "discipline": discipline_of(r), "climbTypes": r.get("climbTypes") or [],
                "routeTitle": r.get("routeTitle", ""), "setterInitials": r.get("setterInitials", ""),
                "finishes": get_route_finishes(r["id"]),
                "tagNames": [tag_name[t] for t in r.get("tags", []) if t in tag_name],
                "createdAt": r["createdAt"], "retiredAt": now_iso(),
            })
    for route_id in route_ids:
        for m in [m for m in DB["routeMedia"] if m["routeId"] == route_id]:
            if m["url"].startswith("/uploads/"):
                (UPLOADS_DIR / m["url"][len("/uploads/"):]).unlink(missing_ok=True)
        shutil.rmtree(UPLOADS_DIR / "routes" / route_id, ignore_errors=True)
    DB["routeMedia"] = [m for m in DB["routeMedia"] if m["routeId"] not in route_ids]
    DB["routeTags"] = [rt for rt in DB["routeTags"] if rt["routeId"] not in route_ids]
    DB["tagVotes"] = [v for v in DB["tagVotes"] if v["routeId"] not in route_ids]
    DB["gradeEstimates"] = [e for e in DB["gradeEstimates"] if e["routeId"] not in route_ids]
    DB["routes"] = [r for r in DB["routes"] if r["id"] not in route_ids]


# ===================== App icon in the user's accent color =====================
# assets/icons/app-icon.svg (the rock on a background rect) is the one source: the
# favicon swaps its background fill, the home-screen PNG rasterizes its 64-grid rects.
ICON_SVG = STATIC_DIR / "assets" / "icons" / "app-icon.svg"
ICON_DEFAULT = "bf2c37"


def icon_color(value):
    c = (value or "").lower().lstrip("#")
    return c if re.fullmatch(r"[0-9a-f]{6}", c) else ICON_DEFAULT


def icon_svg(color):
    return ICON_SVG.read_text(encoding="utf-8").replace(f'fill="#{ICON_DEFAULT}"', f'fill="#{color}"', 1).encode()


def icon_png(color, scale=3):
    n = 64 * scale
    rows = [bytearray(bytes.fromhex(color) * n) for _ in range(n)]
    for fill, d in re.findall(r'<path fill="#([0-9a-f]{6})" d="([^"]+)"', ICON_SVG.read_text(encoding="utf-8")):
        rgb = bytes.fromhex(fill)
        for x, y, w, h in re.findall(r"M(\d+) (-?\d+)h(\d+)v(\d+)", d):
            x, y, w, h = (int(v) * scale for v in (x, y, w, h))
            for yy in range(max(y, 0), min(y + h, n)):
                rows[yy][x * 3:(x + w) * 3] = rgb * w
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


class Handler(BaseHTTPRequestHandler):
    server_version = "PlanetRock/1.0"

    def log_message(self, fmt, *args):
        pass  # keep stdout clean; flip on for debugging

    # ---------- low level helpers ----------
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,Authorization")

    def _accepts_gzip(self):
        return "gzip" in self.headers.get("Accept-Encoding", "")

    # Compresses text-ish bodies when the client supports it and it's worth
    # the CPU cost — small bodies barely shrink once gzip's own header/footer
    # overhead is counted, so skip those.
    def _maybe_gzip(self, body):
        if len(body) < 512 or not self._accepts_gzip():
            return body, False
        return gzip.compress(body, compresslevel=6), True

    def _json(self, status, obj):
        body, compressed = self._maybe_gzip(json.dumps(obj).encode("utf-8"))
        try:
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", "application/json")
            if compressed:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            pass

    def _body(self):
        raw = self._raw  # read in _dispatch, before LOCK is taken
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            raise ApiError(400, "Invalid JSON body.")

    def _auth(self, required=True):
        header = self.headers.get("Authorization", "")
        token = header[7:] if header.startswith("Bearer ") else None
        session = DB["sessions"].get(token) if token else None
        if not session:
            if required:
                raise ApiError(401, "Not authenticated.")
            return None, None
        user = find(DB["users"], id=session["userId"])
        if not user:
            if required:
                raise ApiError(401, "Not authenticated.")
            return None, None
        return session, user

    # File types worth gzipping — everything else (images, fonts) is already
    # compressed, so gzipping it again just burns CPU for no size benefit.
    _COMPRESSIBLE_TYPES = {"text/html", "text/css", "text/javascript", "application/javascript",
                            "application/json", "image/svg+xml"}

    def _serve_file(self, base_dir, rel_path, immutable=False):
        file_path = (base_dir / rel_path.lstrip("/")).resolve()
        try:
            file_path.relative_to(base_dir.resolve())
        except ValueError:
            self.send_error(403)
            return
        if not file_path.is_file():
            self.send_error(404)
            return
        stat = file_path.stat()
        etag = f'"{int(stat.st_mtime_ns):x}-{stat.st_size:x}"'
        if self.headers.get("If-None-Match") == etag:
            try:
                self.send_response(304)
                self._cors()
                self.send_header("ETag", etag)
                self.end_headers()
            except ConnectionError:
                pass
            return
        ctype, _ = mimetypes.guess_type(str(file_path))
        size = stat.st_size
        # Byte ranges: iOS Safari won't play <video> unless the server answers 206.
        status, start, end = 200, 0, size - 1
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        if rng and (rng.group(1) or rng.group(2)):
            if rng.group(1):
                start = int(rng.group(1))
                end = min(int(rng.group(2)), size - 1) if rng.group(2) else size - 1
            else:  # "-N": the last N bytes
                start = max(0, size - int(rng.group(2)))
            if start > end:
                try:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                except ConnectionError:
                    pass
                return
            status = 206
        compressed = False
        if status == 206:
            with open(file_path, "rb") as f:
                f.seek(start)
                data = f.read(end - start + 1)
        else:
            data = file_path.read_bytes()
            if (ctype or "") in self._COMPRESSIBLE_TYPES:
                data, compressed = self._maybe_gzip(data)
        try:
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Accept-Ranges", "bytes")
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            if compressed:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("ETag", etag)
            # App files always revalidate (a redeploy can change them any time) — but
            # revalidation is a cheap 304 via ETag above. Uploads never change under
            # their random names, so browsers may keep them (Reel replays are instant).
            self.send_header("Cache-Control", "public, max-age=31536000, immutable" if immutable else "no-cache")
            self.end_headers()
            self.wfile.write(data)
        except ConnectionError:
            pass  # client navigated away / cancelled the request mid-response

    # ---------- HTTP verbs ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _dispatch(self, method):
        parsed = urlsplit(self.path)
        path = parsed.path
        qs = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        try:
            if path.startswith("/api/"):
                # Read the request body before taking LOCK: a slow 15 MB video
                # upload must not freeze every other request while it streams in.
                length = max(0, int(self.headers.get("Content-Length") or 0))
                if length > MAX_REQUEST_BYTES:
                    raise ApiError(413, "Upload too large.")
                self._raw = self.rfile.read(length) if length else b""
                with LOCK:
                    self._route_api(method, path, qs)
            elif path in ("/icon.svg", "/icon.png"):
                color = icon_color(qs.get("c"))
                body = icon_svg(color) if path == "/icon.svg" else icon_png(color)
                self.send_response(200)
                self.send_header("Content-Type", "image/svg+xml" if path == "/icon.svg" else "image/png")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "public, max-age=86400")  # keyed by ?c=, so a new color is a new URL
                self.end_headers()
                self.wfile.write(body)
            elif path.startswith("/uploads/"):
                self._serve_file(UPLOADS_DIR, path[len("/uploads/"):], immutable=True)
            else:
                self._serve_file(STATIC_DIR, "index.html" if path == "/" else path)
        except ApiError as e:
            try:
                self._json(e.status, {"error": e.message})
            except ConnectionError:
                pass
        except ConnectionError:
            pass  # client disconnected mid-request; nothing to report
        except Exception as e:  # pragma: no cover - defensive
            try:
                self._json(500, {"error": str(e)})
            except ConnectionError:
                pass

    # ---------- API routing ----------
    def _route_api(self, method, path, qs):
        m = re.match(r"^/api/routes/([^/]+)/tags/([^/]+)/vote$", path)
        if method == "POST" and m:
            return self._vote_tag(m.group(1), m.group(2))
        m = re.match(r"^/api/routes/([^/]+)/tags$", path)
        if method == "GET" and m:
            return self._get_route_tags(m.group(1))
        if method == "POST" and m:
            return self._add_route_tag(m.group(1))
        m = re.match(r"^/api/routes/([^/]+)/estimate$", path)
        if method == "POST" and m:
            return self._submit_estimate(m.group(1))
        m = re.match(r"^/api/routes/([^/]+)/log$", path)
        if method == "POST" and m:
            return self._log_send(m.group(1))
        m = re.match(r"^/api/routes/([^/]+)/detail$", path)
        if method == "GET" and m:
            return self._route_detail(m.group(1))
        m = re.match(r"^/api/media/([^/]+)$", path)
        if method == "DELETE" and m:
            return self._delete_media(m.group(1))
        m = re.match(r"^/api/routes/([^/]+)/media$", path)
        if method == "GET" and m:
            return self._get_media(m.group(1))
        if method == "POST" and m:
            return self._post_media(m.group(1))
        m = re.match(r"^/api/routes/([^/]+)$", path)
        if method == "GET" and m:
            return self._get_route(m.group(1))
        if method == "PATCH" and m:
            return self._update_route(m.group(1))
        if method == "DELETE" and m:
            return self._delete_route(m.group(1))
        if path == "/api/routes" and method == "GET":
            return self._list_routes(qs)
        if path == "/api/routes" and method == "POST":
            return self._create_route()

        if path == "/api/gyms" and method == "GET":
            return self._json(200, DB["gyms"])
        m = re.match(r"^/api/gyms/([^/]+)$", path)
        if method == "GET" and m:
            gym = find(DB["gyms"], id=m.group(1))
            return self._json(200, gym) if gym else self._json(404, {"error": "Gym not found"})
        m = re.match(r"^/api/gyms/([^/]+)/route-history$", path)
        if method == "GET" and m:
            return self._route_history(m.group(1))
        m = re.match(r"^/api/gyms/([^/]+)/wall-sections/([^/]+)/reset$", path)
        if method == "POST" and m:
            return self._reset_wall_section(m.group(1), m.group(2))

        if path == "/api/tags" and method == "GET":
            return self._json(200, DB["tags"])

        if path == "/api/session" and method == "GET":
            session, user = self._auth()
            return self._json(200, {"user": public_user(user), "gymId": session.get("gymId")})
        if path == "/api/session" and method == "PATCH":
            session, user = self._auth()
            body = self._body()
            session["gymId"] = body.get("gymId", session.get("gymId"))
            save_db()
            return self._json(200, {"gymId": session["gymId"]})

        if path == "/api/auth/signup" and method == "POST":
            return self._signup()
        if path == "/api/auth/login" and method == "POST":
            return self._login()
        if path == "/api/auth/logout" and method == "POST":
            return self._logout()
        if path == "/api/auth/reset-request" and method == "POST":
            return self._reset_request()
        if path == "/api/auth/reset-confirm" and method == "POST":
            return self._reset_confirm()

        m = re.match(r"^/api/users/([^/]+)/log$", path)
        if method == "GET" and m:
            return self._user_log(m.group(1), qs.get("adminPassword"))
        m = re.match(r"^/api/log/([^/]+)$", path)
        if method == "DELETE" and m:
            return self._delete_log_entry(m.group(1))
        m = re.match(r"^/api/users/([^/]+)/stats$", path)
        if method == "GET" and m:
            return self._user_stats(m.group(1), qs.get("adminPassword"))
        if path == "/api/users/search" and method == "GET":
            return self._search_users(qs.get("q", ""))
        m = re.match(r"^/api/users/([^/]+)$", path)
        if method == "GET" and m:
            return self._get_user(m.group(1))
        if method == "PATCH" and m:
            return self._update_user(m.group(1))

        if path == "/api/friends" and method == "GET":
            return self._friends_list()
        if path == "/api/friends/incoming" and method == "GET":
            return self._friends_incoming()
        if path == "/api/friends/outgoing" and method == "GET":
            return self._friends_outgoing()
        if path == "/api/friends/request" and method == "POST":
            return self._friends_request()
        if path == "/api/friends/respond" and method == "POST":
            return self._friends_respond()
        if path == "/api/friends/remove" and method == "POST":
            return self._friends_remove()

        if path == "/api/uploads" and method == "POST":
            return self._upload_start()
        m = re.match(r"^/api/uploads/([^/]+)/complete$", path)
        if m and method == "POST":
            return self._upload_complete(m.group(1))
        m = re.match(r"^/api/uploads/([^/]+)$", path)
        if m and method == "PUT":
            return self._upload_chunk(m.group(1), qs)
        if m and method == "GET":
            return self._upload_status(m.group(1))
        if m and method == "DELETE":
            return self._upload_abort(m.group(1))

        if path == "/api/reel" and method == "GET":
            return self._reel_list(qs)
        m = re.match(r"^/api/reel/([^/]+)/(like|comments)$", path)
        if m and (m.group(2), method) == ("like", "POST"):
            return self._reel_like(m.group(1))
        if m and m.group(2) == "comments" and method in ("GET", "POST"):
            return self._reel_comments(m.group(1)) if method == "GET" else self._reel_comment_add(m.group(1))
        m = re.match(r"^/api/reel/([^/]+)/comments/([^/]+)$", path)
        if method == "DELETE" and m:
            return self._reel_comment_delete(m.group(1), m.group(2))
        m = re.match(r"^/api/reel/([^/]+)$", path)
        if method == "GET" and m:
            return self._reel_one(m.group(1))

        if path == "/api/conversations" and method == "GET":
            return self._conversations()
        m = re.match(r"^/api/messages/([^/]+)$", path)
        if m and method == "GET":
            return self._thread(m.group(1))
        if m and method == "POST":
            return self._send_message(m.group(1))

        if path == "/api/admin/users" and method == "GET":
            return self._admin_list_users(qs.get("password", ""))
        if path == "/api/admin/stats" and method == "GET":
            return self._admin_stats(qs.get("password", ""))
        if path == "/api/admin/feed" and method == "GET":
            return self._admin_feed(qs.get("password", ""))
        m = re.match(r"^/api/admin/users/([^/]+)$", path)
        if method == "DELETE" and m:
            return self._admin_delete_user(m.group(1))
        m = re.match(r"^/api/admin/tags/([^/]+)$", path)
        if method == "DELETE" and m:
            return self._admin_delete_tag(m.group(1))

        raise ApiError(404, f"No such endpoint: {method} {path}")

    # ---------- Auth ----------
    def _signup(self):
        body = self._body()
        name, email, password = body.get("name", "").strip(), body.get("email", "").strip(), body.get("password", "")
        if not name or not email or not password:
            raise ApiError(400, "Name, email and password are required.")
        if find_user_by_email(email):
            raise ApiError(409, "An account with that email already exists.")
        user = {
            "id": uid("user"), "email": email, "password": hash_password(password), "name": name,
            "profilePicture": None, "age": None, "hometown": None, "climbingStartDate": None,
            "favoriteHoldType": None, "selfReportedHighestGrade": None,
            "privacy": {"profilePublic": True, "logPublic": True}, "createdAt": now_iso(),
        }
        DB["users"].append(user)
        token = secrets.token_hex(20)
        DB["sessions"][token] = {"userId": user["id"], "gymId": DB["gyms"][0]["id"] if DB["gyms"] else None}
        save_db()
        self._json(201, {"token": token, "user": public_user(user), "gymId": DB["sessions"][token]["gymId"]})

    def _login(self):
        body = self._body()
        email, password = body.get("email", "").strip(), body.get("password", "")
        user = find_user_by_email(email)
        if not user or not verify_password(password, user["password"]):
            raise ApiError(401, "Invalid email or password.")
        token = secrets.token_hex(20)
        DB["sessions"][token] = {"userId": user["id"], "gymId": DB["gyms"][0]["id"] if DB["gyms"] else None}
        save_db()
        self._json(200, {"token": token, "user": public_user(user), "gymId": DB["sessions"][token]["gymId"]})

    def _logout(self):
        header = self.headers.get("Authorization", "")
        token = header[7:] if header.startswith("Bearer ") else None
        if token in DB["sessions"]:
            del DB["sessions"][token]
            save_db()
        self._json(200, {"ok": True})

    def _reset_request(self):
        body = self._body()
        user = find_user_by_email(body.get("email", ""))
        if not user:
            raise ApiError(404, "No account found with that email.")
        if user["email"].lower() == DEMO_EMAIL:
            raise ApiError(403, "Password reset is disabled for the demo account.")
        self._json(200, {"ok": True})

    def _reset_confirm(self):
        body = self._body()
        if body.get("code") != "000000":
            raise ApiError(400, "Invalid reset code.")
        user = find_user_by_email(body.get("email", ""))
        if not user:
            raise ApiError(404, "No account found with that email.")
        if user["email"].lower() == DEMO_EMAIL:
            raise ApiError(403, "Password reset is disabled for the demo account.")
        user["password"] = hash_password(body.get("password", ""))
        save_db()
        self._json(200, {"ok": True})

    # ---------- Routes ----------
    def _list_routes(self, qs):
        gym_id = qs.get("gymId")
        include_inactive = qs.get("includeInactive") == "1"
        routes = [r for r in DB["routes"] if (not gym_id or r["gymId"] == gym_id) and (include_inactive or r["active"])]
        self._json(200, [route_summary(r) for r in routes])

    # Every route the gym has retired (reset or deleted), for the all-time stats.
    def _route_history(self, gym_id):
        self._json(200, [r for r in DB["routeArchive"] if r["gymId"] == gym_id])

    def _get_route(self, route_id):
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        self._json(200, route_summary(route))

    def _route_detail(self, route_id):
        _, user = self._auth(required=False)
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        uid_ = user["id"] if user else None
        self._json(200, {
            "route": route,
            "tagDetails": get_route_tag_details(route_id, uid_),
            "communityGrade": get_community_grade(route_id),
            "gradeDistribution": get_grade_distribution(route_id),
            "finishes": get_route_finishes(route_id),
            "senders": get_route_senders(route_id),
            "mySends": get_user_send_count(uid_, route_id) if uid_ else 0,
            "myEstimate": (get_user_estimate(route_id, uid_) or {}).get("grade") if uid_ else None,
            "media": get_route_media(route_id, uid_),
        })

    def _get_media(self, route_id):
        _, user = self._auth(required=False)
        uid_ = user["id"] if user else None
        if not route_known(route_id, uid_):
            raise ApiError(404, "Route not found.")
        self._json(200, get_route_media(route_id, uid_))

    def _delete_media(self, media_id):
        _, user = self._auth()
        m = find(DB["routeMedia"], id=media_id)
        if not m:
            raise ApiError(404, "Media not found.")
        if m["uploadedBy"] != user["id"] and self._body().get("adminPassword") != ADMIN_PASSWORD:
            raise ApiError(403, "You can only remove your own media.")
        drop_media(m)
        save_db()
        self._json(200, {"ok": True})

    def _post_media(self, route_id):
        _, user = self._auth()
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        body = self._body()
        if not body.get("dataUrl"):
            raise ApiError(400, "dataUrl is required.")
        visibility = "private" if body.get("visibility") == "private" else "public"
        try:
            kind, url = save_route_media_file(route_id, body["dataUrl"])
        except ValueError as e:
            raise ApiError(400, str(e))
        media = add_route_media(route_id, user["id"], kind, url, visibility=visibility)
        save_db()
        self._json(201, media)

    def _create_route(self):
        _, user = self._auth()
        body = self._body()
        gym_id = body.get("gymId")
        if not gym_id or body.get("mapX") is None or body.get("mapY") is None:
            raise ApiError(400, "gymId, mapX and mapY are required.")
        if not find(DB["gyms"], id=gym_id):
            raise ApiError(404, "Gym not found.")

        discipline = body.get("discipline") or "boulder"
        if discipline not in DISCIPLINES:
            raise ApiError(400, "discipline must be 'boulder' or 'rope'.")
        hold_type = body.get("holdType") or "Jug"
        hold_color = body.get("holdColor") or "Red"
        official_grade = body.get("officialGrade")
        if official_grade in (None, ""):
            official_grade = None
        else:
            try:
                official_grade = max(0, min(max_grade_for(discipline), int(official_grade)))
            except (TypeError, ValueError):
                raise ApiError(400, "officialGrade must be a number.")
        climb_types = []
        route_title = setter_initials = ""
        if discipline == "rope":
            climb_types = _clean_climb_types(body.get("climbTypes"))
            route_title = _clean_text(body.get("routeTitle"), 60)
            setter_initials = _clean_text(body.get("setterInitials"), 4).upper()

        tag_ids = []
        for tag_name in body.get("tags") or []:
            tag_name = tag_name.strip()
            if not tag_name:
                continue
            tag = find(DB["tags"], name=tag_name) or {"id": uid("tag"), "name": tag_name}
            if not find(DB["tags"], id=tag["id"]):
                DB["tags"].append(tag)
            tag_ids.append(tag["id"])

        route = {
            "id": uid("route"), "gymId": gym_id,
            "wallSection": body.get("wallSection"),
            "mapX": float(body["mapX"]), "mapY": float(body["mapY"]),
            "holdType": hold_type, "holdTypes": body.get("holdTypes") or [hold_type],
            "holdColor": hold_color, "officialGrade": official_grade,
            "discipline": discipline, "climbTypes": climb_types,
            "routeTitle": route_title, "setterInitials": setter_initials,
            "tags": tag_ids, "photoUrl": None,
            "createdAt": now_iso(), "createdBy": user["id"], "active": True,
        }
        DB["routes"].append(route)
        for tag_id in tag_ids:
            DB["routeTags"].append({"id": uid("rtag"), "routeId": route["id"], "tagId": tag_id})

        if body.get("photoDataUrl"):
            try:
                kind, url = save_route_media_file(route["id"], body["photoDataUrl"])
                add_route_media(route["id"], user["id"], kind, url)
            except ValueError as e:
                raise ApiError(400, str(e))

        save_db()
        self._json(201, route_summary(route))

    def _update_route(self, route_id):
        _, user = self._auth()
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        body = self._body()
        for field in ["wallSection", "mapX", "mapY", "holdType", "holdTypes",
                      "holdColor", "officialGrade", "active", "photoUrl"]:
            if field in body:
                route[field] = body[field]
        # Discipline is fixed at creation (changing it would reinterpret the
        # grade), but the rope-only details can be edited.
        if discipline_of(route) == "rope":
            if "climbTypes" in body:
                route["climbTypes"] = _clean_climb_types(body["climbTypes"])
            if "routeTitle" in body:
                route["routeTitle"] = _clean_text(body["routeTitle"], 60)
            if "setterInitials" in body:
                route["setterInitials"] = _clean_text(body["setterInitials"], 4).upper()
        save_db()
        self._json(200, route_summary(route))

    def _delete_route(self, route_id):
        self._auth()
        body = self._body()
        if body.get("password") not in (DELETE_ROUTE_PASSWORD, ADMIN_DELETE_PASSWORD):
            raise ApiError(403, "Incorrect delete password.")
        route = find(DB["routes"], id=route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        purge_routes({route_id})
        save_db()
        self._json(200, {"ok": True})

    def _get_route_tags(self, route_id):
        _, user = self._auth(required=False)
        self._json(200, get_route_tag_details(route_id, user["id"] if user else None))

    def _add_route_tag(self, route_id):
        _, user = self._auth()
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        body = self._body()
        name = (body.get("name") or "").strip()
        if not name:
            raise ApiError(400, "Tag name is required.")
        tag = find(DB["tags"], name=name)
        if not tag:
            tag = {"id": uid("tag"), "name": name}
            DB["tags"].append(tag)
        if not find(DB["routeTags"], routeId=route_id, tagId=tag["id"]):
            DB["routeTags"].append({"id": uid("rtag"), "routeId": route_id, "tagId": tag["id"]})
            route["tags"].append(tag["id"])
            save_db()
        self._json(201, tag)

    def _vote_tag(self, route_id, tag_id):
        _, user = self._auth()
        body = self._body()
        vote = 1 if body.get("vote") in (1, "1", True) else -1
        existing = find(DB["tagVotes"], routeId=route_id, tagId=tag_id, userId=user["id"])
        if existing:
            if existing["vote"] == vote:
                DB["tagVotes"].remove(existing)
            else:
                existing["vote"] = vote
        else:
            DB["tagVotes"].append({"id": uid("vote"), "routeId": route_id, "tagId": tag_id, "userId": user["id"], "vote": vote})
        save_db()
        self._json(200, {"ok": True})

    def _submit_estimate(self, route_id):
        _, user = self._auth()
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        body = self._body()
        max_grade = max_grade_for(discipline_of(route))
        try:
            grade = max(0, min(max_grade, round(float(body.get("grade")))))
        except (TypeError, ValueError):
            raise ApiError(400, f"grade must be a number 0-{max_grade}.")
        existing = get_user_estimate(route_id, user["id"])
        if existing:
            existing["grade"] = grade
            existing["updatedAt"] = now_iso()
        else:
            DB["gradeEstimates"].append({
                "id": uid("est"), "routeId": route_id, "userId": user["id"], "grade": grade,
                "createdAt": now_iso(), "updatedAt": now_iso(),
            })
        save_db()
        self._json(200, {"ok": True})

    def _log_send(self, route_id):
        _, user = self._auth()
        route = get_route(route_id)
        if not route:
            raise ApiError(404, "Route not found.")
        body = self._body()
        now = datetime.now(timezone.utc)
        recent = [l for l in DB["climbingLog"] if l["userId"] == user["id"] and l["routeId"] == route_id]
        for l in recent:
            try:
                completed = datetime.fromisoformat(l["completedAt"].replace("Z", "+00:00"))
            except ValueError:
                continue
            if (now - completed).total_seconds() < 8:
                return self._json(200, {"ok": True, "entry": l, "duplicate": True})
        entry = {
            "id": uid("log"), "userId": user["id"], "routeId": route_id, "completedAt": now_iso(),
            "flash": bool(body.get("flash")),
            "project": bool(body.get("project")),  # the climber was working this route as a project when they sent it
            "snapshot": {
                "holdColor": route["holdColor"], "holdType": route["holdType"],
                "officialGrade": route["officialGrade"], "wallSection": route.get("wallSection"),
                "discipline": discipline_of(route), "climbTypes": route.get("climbTypes") or [],
                "routeTitle": route.get("routeTitle", ""), "setterInitials": route.get("setterInitials", ""),
            },
        }
        DB["climbingLog"].append(entry)
        if entry["project"]:  # sending a project finishes it: it leaves the user's project list, the log keeps the tag
            user["projectIds"] = [i for i in (user.get("projectIds") or []) if i != route_id]

        media = None
        if body.get("mediaDataUrl"):
            try:
                kind, url = save_route_media_file(route_id, body["mediaDataUrl"])
                media = add_route_media(route_id, user["id"], kind, url, log_entry_id=entry["id"])
            except ValueError as e:
                raise ApiError(400, str(e))

        save_db()
        self._json(201, {"ok": True, "entry": entry, "media": media})

    # ---------- Users ----------
    def _visible_profile(self, target, viewer):
        if viewer and (viewer["id"] == target["id"] or relationship(viewer["id"], target["id"]) == "accepted"):
            return public_user(target)
        if target["privacy"]["profilePublic"]:
            return public_user(target)
        return {"id": target["id"], "name": target["name"], "privacy": target["privacy"], "accentColor": target.get("accentColor")}

    def _get_user(self, user_id):
        _, viewer = self._auth(required=False)
        target = find(DB["users"], id=user_id)
        if not target:
            raise ApiError(404, "User not found.")
        self._json(200, self._visible_profile(target, viewer))

    def _update_user(self, user_id):
        _, user = self._auth()
        if user["id"] != user_id:
            raise ApiError(403, "You can only edit your own profile.")
        body = self._body()
        color = body.get("accentColor")
        if color is not None and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(color)):
            raise ApiError(400, "accentColor must be a hex color like #7f56d9.")
        ids = body.get("projectIds")
        if ids is not None:
            if not (isinstance(ids, list) and all(isinstance(i, str) for i in ids)):
                raise ApiError(400, "projectIds must be a list of route ids.")
            body["projectIds"] = list(dict.fromkeys(ids))[:500]  # de-duplicated, capped
        tabs = body.get("hiddenTabs")
        if tabs is not None and not (isinstance(tabs, list) and set(tabs) <= {"reel", "friends"}):
            raise ApiError(400, "hiddenTabs may only list reel and friends.")
        for field in ["name", "age", "hometown", "climbingStartDate", "favoriteHoldType", "climbingShoe",
                      "selfReportedHighestGrade", "profilePicture", "privacy", "accentColor", "hiddenTabs", "projectIds"]:
            if field in body:
                user[field] = _clean_text(body[field], 60) if field == "climbingShoe" else body[field]
        save_db()
        self._json(200, public_user(user))

    def _can_view_log(self, target, viewer):
        if not target:
            return False
        if viewer and viewer["id"] == target["id"]:
            return True
        if viewer and relationship(viewer["id"], target["id"]) == "accepted" and target["privacy"]["logPublic"]:
            return True
        return False

    def _user_log(self, user_id, admin_password=None):
        _, viewer = self._auth(required=False)
        target = find(DB["users"], id=user_id)
        is_admin = viewer and admin_password == ADMIN_PASSWORD
        if not target or not (is_admin or self._can_view_log(target, viewer)):
            raise ApiError(403, "This climbing log is not available to view.")
        self._json(200, get_log_entries(user_id))

    def _delete_log_entry(self, log_id):
        _, user = self._auth()
        entry = find(DB["climbingLog"], id=log_id)
        if not entry:
            raise ApiError(404, "Log entry not found.")
        if entry["userId"] != user["id"]:
            raise ApiError(403, "You can only delete your own log entries.")
        linked_media = [m for m in DB["routeMedia"] if m.get("logEntryId") == log_id]
        for m in linked_media:
            if m["url"].startswith("/uploads/"):
                (UPLOADS_DIR / m["url"][len("/uploads/"):]).unlink(missing_ok=True)
        DB["routeMedia"] = [m for m in DB["routeMedia"] if m.get("logEntryId") != log_id]
        DB["climbingLog"].remove(entry)
        save_db()
        self._json(200, {"ok": True})

    def _reset_wall_section(self, gym_id, wall_section):
        self._auth()
        body = self._body()
        if body.get("routesetterKey") != ROUTESETTER_KEY:
            raise ApiError(403, "Incorrect routesetter key.")
        target_ids = {r["id"] for r in DB["routes"] if r["gymId"] == gym_id and r.get("wallSection") == wall_section}
        purge_routes(target_ids)
        gym = find(DB["gyms"], id=gym_id)
        if gym:
            gym.setdefault("resets", {})[wall_section] = now_iso()
        save_db()
        self._json(200, {"ok": True, "removed": len(target_ids)})

    def _user_stats(self, user_id, admin_password=None):
        _, viewer = self._auth(required=False)
        target = find(DB["users"], id=user_id)
        if not target:
            raise ApiError(404, "User not found.")
        allowed = (viewer and viewer["id"] == user_id) or target["privacy"]["profilePublic"] or \
                  (viewer and relationship(viewer["id"], user_id) == "accepted") or \
                  (viewer and admin_password == ADMIN_PASSWORD)
        if not allowed:
            raise ApiError(403, "This profile is private.")
        self._json(200, compute_user_stats(user_id))

    def _search_users(self, q):
        _, viewer = self._auth()
        q = q.strip().lower()
        if not q:
            return self._json(200, [])
        results = [
            public_user(u) for u in DB["users"]
            if u["id"] != viewer["id"] and (q in u["name"].lower() or q in u["email"].lower())
        ]
        self._json(200, results)

    # ---------- Friends ----------
    def _friends_list(self):
        _, user = self._auth()
        ids = get_accepted_friend_ids(user["id"])
        self._json(200, [public_user(u) for u in DB["users"] if u["id"] in ids])

    def _friends_incoming(self):
        _, user = self._auth()
        reqs = [f for f in DB["friendships"] if f["friendUserId"] == user["id"] and f["status"] == "pending"]
        self._json(200, [{"friendship": f, "user": public_user(find(DB["users"], id=f["userId"]))} for f in reqs])

    def _friends_outgoing(self):
        _, user = self._auth()
        reqs = [f for f in DB["friendships"] if f["userId"] == user["id"] and f["status"] == "pending"]
        self._json(200, [{"friendship": f, "user": public_user(find(DB["users"], id=f["friendUserId"]))} for f in reqs])

    def _friends_request(self):
        _, user = self._auth()
        body = self._body()
        target_id = body.get("targetUserId")
        if not target_id or target_id == user["id"]:
            raise ApiError(400, "Invalid target user.")
        existing = find(DB["friendships"], userId=user["id"], friendUserId=target_id) or \
                   find(DB["friendships"], userId=target_id, friendUserId=user["id"])
        if existing:
            return self._json(200, existing)
        f = {"id": uid("fr"), "userId": user["id"], "friendUserId": target_id, "status": "pending"}
        DB["friendships"].append(f)
        save_db()
        self._json(201, f)

    def _friends_respond(self):
        _, user = self._auth()
        body = self._body()
        f = find(DB["friendships"], id=body.get("friendshipId"))
        if not f or f["friendUserId"] != user["id"]:
            raise ApiError(404, "Request not found.")
        if body.get("accept"):
            f["status"] = "accepted"
        else:
            DB["friendships"].remove(f)
        save_db()
        self._json(200, {"ok": True})

    def _friends_remove(self):
        _, user = self._auth()
        body = self._body()
        target_id = body.get("friendUserId")
        DB["friendships"] = [
            f for f in DB["friendships"]
            if not ({f["userId"], f["friendUserId"]} == {user["id"], target_id})
        ]
        save_db()
        self._json(200, {"ok": True})

    # ---------- Uploads ----------
    def _upload_or_404(self, upload_id, user):
        up = UPLOADS.get(upload_id)
        if not up or up["userId"] != user["id"]:
            raise ApiError(404, "Upload not found.")
        up["touched"] = time.time()
        return up

    def _upload_start(self):
        _, user = self._auth()
        drop_stale_uploads()
        body = self._body()
        kind = "video" if body.get("kind") == "video" else "photo"
        size = body.get("size")
        if not isinstance(size, int) or size <= 0:
            raise ApiError(400, "size is required.")
        if size > UPLOAD_LIMITS[kind]:
            raise ApiError(413, f"{kind.capitalize()} too large (max {UPLOAD_LIMITS[kind] // (1024 * 1024)}MB).")
        if sum(1 for u in UPLOADS.values() if u["userId"] == user["id"]) >= UPLOAD_MAX_PENDING:
            raise ApiError(429, "Too many uploads in progress.")
        upload_id = uid("up")
        path = PART_DIR / f"{upload_id}.part"
        path.write_bytes(b"")
        UPLOADS[upload_id] = {"userId": user["id"], "kind": kind, "size": size, "received": 0, "path": str(path), "touched": time.time()}
        self._json(201, {"id": upload_id, "chunkSize": UPLOAD_CHUNK_BYTES})

    def _upload_status(self, upload_id):
        _, user = self._auth()
        up = self._upload_or_404(upload_id, user)
        self._json(200, {"received": up["received"], "size": up["size"]})

    def _upload_chunk(self, upload_id, qs):
        _, user = self._auth()
        up = self._upload_or_404(upload_id, user)
        offset = qs_int(qs.get("offset"), 0, 0, up["size"])
        chunk = self._raw
        if offset != up["received"]:  # a retry of a chunk that actually landed, or a gap: tell the client where we are
            return self._json(409, {"error": "Offset mismatch.", "received": up["received"]})
        if not chunk or up["received"] + len(chunk) > up["size"]:
            raise ApiError(400, "Bad chunk size.")
        with open(up["path"], "ab") as f:
            f.write(chunk)
        up["received"] += len(chunk)
        self._json(200, {"received": up["received"]})

    def _upload_abort(self, upload_id):
        _, user = self._auth()
        self._upload_or_404(upload_id, user)
        drop_upload(upload_id)
        self._json(200, {"ok": True})

    def _upload_complete(self, upload_id):
        _, user = self._auth()
        up = self._upload_or_404(upload_id, user)
        body = self._body()
        route_id = body.get("routeId")
        if not isinstance(route_id, str) or not route_known(route_id, user["id"]):
            raise ApiError(404, "Route not found.")
        if up["received"] != up["size"]:
            raise ApiError(400, "Upload is incomplete.")
        kind, ext = sniff_media(up["path"])
        if kind != up["kind"]:
            drop_upload(upload_id)
            raise ApiError(400, "That file isn't a supported photo or video.")
        log_entry_id = body.get("logEntryId")
        if log_entry_id and not find(DB["climbingLog"], id=log_entry_id, userId=user["id"], routeId=route_id):
            log_entry_id = None
        visibility = "private" if body.get("visibility") == "private" else "public"
        filename = f"{uuid.uuid4().hex}.{ext}"
        shutil.move(up["path"], route_dir(route_id) / filename)
        UPLOADS.pop(upload_id, None)
        media = add_route_media(route_id, user["id"], kind, f"/uploads/routes/{route_id}/{filename}",
                                log_entry_id=log_entry_id, visibility=visibility)
        poster =body.get("posterDataUrl")
        if kind == "video" and isinstance(poster, str):
            try:
                poster_kind, poster_url = save_route_media_file(route_id, poster)
                if poster_kind == "photo":
                    media["posterUrl"] = poster_url
            except ValueError:
                pass  # a bad poster is not worth failing the upload for
        save_db()
        self._json(201, media)

    # ---------- Reel ----------
    def _reel_list(self, qs):
        _, user = self._auth()
        gym_id = qs.get("gymId")
        route_ids = {r["id"] for r in DB["routes"] if not gym_id or r["gymId"] == gym_id}
        items = [m for m in DB["routeMedia"] if is_reel_video(m) and m["routeId"] in route_ids]
        if qs.get("sort") == "popular":
            items.sort(key=lambda m: (len(m.get("likes", [])) + len(m.get("comments", [])), m["createdAt"]), reverse=True)
        else:
            items.sort(key=lambda m: m["createdAt"], reverse=True)
        offset = qs_int(qs.get("offset"), 0, 0, len(items))
        limit = qs_int(qs.get("limit"), 6, 1, 20)
        page = items[offset:offset + limit]
        pics = {}
        for m in page:
            u = find(DB["users"], id=m["uploadedBy"])
            if u and u.get("profilePicture"):
                pics[u["id"]] = u["profilePicture"]
        self._json(200, {
            "items": [reel_item(m, user["id"]) for m in page],
            "pics": pics,
            "next": offset + limit if offset + limit < len(items) else None,
        })

    def _reel_media_or_404(self, media_id):
        m = reel_media(media_id)
        if not m:
            raise ApiError(404, "Video not found.")
        return m

    def _reel_one(self, media_id):
        _, user = self._auth()
        self._json(200, reel_item(self._reel_media_or_404(media_id), user["id"], with_pic=True))

    def _reel_like(self, media_id):
        _, user = self._auth()
        m = self._reel_media_or_404(media_id)
        likes = m.setdefault("likes", [])
        if user["id"] in likes:
            likes.remove(user["id"])
        else:
            likes.append(user["id"])
        save_db()
        self._json(200, {"liked": user["id"] in likes, "likeCount": len(likes)})

    def _reel_comments(self, media_id):
        _, user = self._auth()
        m = self._reel_media_or_404(media_id)
        out = []
        for c in m.get("comments", []):
            author = find(DB["users"], id=c["userId"])
            out.append({"id": c["id"], "text": c["text"], "createdAt": c["createdAt"],
                        "user": {"id": c["userId"], "name": author["name"] if author else "Unknown"},
                        "mine": c["userId"] == user["id"]})
        self._json(200, out)

    def _reel_comment_add(self, media_id):
        _, user = self._auth()
        m = self._reel_media_or_404(media_id)
        text = _clean_text(self._body().get("text"), 500)
        if not text:
            raise ApiError(400, "Comment is empty.")
        m.setdefault("comments", []).append({"id": uid("cmt"), "userId": user["id"], "text": text, "createdAt": now_iso()})
        save_db()
        self._json(201, {"commentCount": len(m["comments"])})

    def _reel_comment_delete(self, media_id, comment_id):
        _, user = self._auth()
        m = self._reel_media_or_404(media_id)
        mine = [c for c in m.get("comments", []) if c["id"] == comment_id and c["userId"] == user["id"]]
        if not mine:
            raise ApiError(404, "Comment not found.")
        m["comments"].remove(mine[0])
        save_db()
        self._json(200, {"commentCount": len(m["comments"])})

    # ---------- Messages (friends only) ----------
    def _friend_or_403(self, user, friend_id):
        if friend_id not in get_accepted_friend_ids(user["id"]):
            raise ApiError(403, "You can only message friends.")

    def _conversations(self):
        _, user = self._auth()
        out = []
        for fid in get_accepted_friend_ids(user["id"]):
            friend = find(DB["users"], id=fid)
            if not friend:
                continue
            thread = thread_between(user["id"], fid)  # appended in order, so the last is the newest
            last = thread[-1] if thread else None
            out.append({
                "user": public_user(friend),
                "last": {"text": last["text"], "isReel": bool(last.get("reelId")),
                         "fromMe": last["fromUserId"] == user["id"], "createdAt": last["createdAt"]} if last else None,
                "unread": sum(1 for m in thread if m["toUserId"] == user["id"] and not m.get("readAt")),
            })
        out.sort(key=lambda c: c["user"]["name"].lower())
        out.sort(key=lambda c: c["last"]["createdAt"] if c["last"] else "", reverse=True)  # stable: chatted-with first
        self._json(200, out)

    def _thread(self, friend_id):
        _, user = self._auth()
        self._friend_or_403(user, friend_id)
        thread = thread_between(user["id"], friend_id)
        stamp = now_iso()
        unread = [m for m in thread if m["toUserId"] == user["id"] and not m.get("readAt")]
        for m in unread:
            m["readAt"] = stamp
        if unread:
            save_db()
        out = []
        for m in thread[-100:]:
            rm = reel_media(m.get("reelId"))
            out.append({**m, "reel": reel_item(rm, user["id"]) if rm else None})
        self._json(200, out)

    def _send_message(self, friend_id):
        _, user = self._auth()
        self._friend_or_403(user, friend_id)
        body = self._body()
        text = _clean_text(body.get("text"), 1000)
        reel_id = body.get("reelId") if isinstance(body.get("reelId"), str) else None
        if reel_id and not reel_media(reel_id):
            raise ApiError(404, "Video not found.")
        if not text and not reel_id:
            raise ApiError(400, "Message is empty.")
        msg = {"id": uid("msg"), "fromUserId": user["id"], "toUserId": friend_id, "text": text,
               "reelId": reel_id, "createdAt": now_iso(), "readAt": None}
        DB["messages"].append(msg)
        save_db()
        self._json(201, msg)

    # ---------- Admin ----------
    def _admin_list_users(self, password):
        self._auth()
        if password != ADMIN_PASSWORD:
            raise ApiError(403, "Incorrect admin password.")
        self._json(200, [public_user(u) for u in DB["users"]])

    def _admin_stats(self, password):
        self._auth()
        if password != ADMIN_PASSWORD:
            raise ApiError(403, "Incorrect admin password.")
        week_ago = datetime.now(timezone.utc) - timedelta(days=7)

        def recent(iso):
            return datetime.fromisoformat(iso.replace("Z", "+00:00")) >= week_ago

        self._json(200, {
            "totalUsers": len(DB["users"]),
            "usersThisWeek": sum(recent(u["createdAt"]) for u in DB["users"]),
            "totalSends": len(DB["climbingLog"]),
            "sendsThisWeek": sum(recent(l["completedAt"]) for l in DB["climbingLog"]),
            "signupDates": sorted(u["createdAt"] for u in DB["users"]),
        })

    def _admin_feed(self, password):
        self._auth()
        if password != ADMIN_PASSWORD:
            raise ApiError(403, "Incorrect admin password.")
        names = {u["id"]: u["name"] for u in DB["users"]}
        latest = sorted(DB["climbingLog"], key=lambda l: l["completedAt"], reverse=True)[:100]
        self._json(200, [{"id": l["id"], "userName": names.get(l["userId"], "Unknown"), "completedAt": l["completedAt"],
                          "flash": bool(l.get("flash")), "snapshot": l.get("snapshot", {})} for l in latest])

    def _admin_delete_user(self, user_id):
        self._auth()
        body = self._body()
        if body.get("password") != ADMIN_DELETE_PASSWORD:
            raise ApiError(403, "Incorrect admin password.")
        if not find(DB["users"], id=user_id):
            raise ApiError(404, "User not found.")
        DB["climbingLog"] = [l for l in DB["climbingLog"] if l["userId"] != user_id]
        DB["friendships"] = [f for f in DB["friendships"] if user_id not in (f["userId"], f["friendUserId"])]
        DB["gradeEstimates"] = [e for e in DB["gradeEstimates"] if e["userId"] != user_id]
        DB["tagVotes"] = [v for v in DB["tagVotes"] if v["userId"] != user_id]
        DB["messages"] = [m for m in DB["messages"] if user_id not in (m["fromUserId"], m["toUserId"])]
        for token in [t for t, s in DB["sessions"].items() if s["userId"] == user_id]:
            del DB["sessions"][token]
        DB["users"] = [u for u in DB["users"] if u["id"] != user_id]
        save_db()
        self._json(200, {"ok": True})

    def _admin_delete_tag(self, tag_id):
        self._auth()
        body = self._body()
        if body.get("password") != ADMIN_DELETE_PASSWORD:
            raise ApiError(403, "Incorrect admin password.")
        if not find(DB["tags"], id=tag_id):
            raise ApiError(404, "Tag not found.")
        DB["tags"] = [t for t in DB["tags"] if t["id"] != tag_id]
        DB["routeTags"] = [rt for rt in DB["routeTags"] if rt["tagId"] != tag_id]
        DB["tagVotes"] = [v for v in DB["tagVotes"] if v["tagId"] != tag_id]
        for route in DB["routes"]:
            if tag_id in route.get("tags", []):
                route["tags"] = [t for t in route["tags"] if t != tag_id]
        save_db()
        self._json(200, {"ok": True})


def main():
    import sys
    # Hosting platforms (Render, Fly.io, etc.) assign a port via $PORT; fall
    # back to a CLI arg for local runs, then 5173 as a plain default.
    port = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 5173))
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"Planet Rock server running on port {port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        _flush_now()


if __name__ == "__main__":
    main()
