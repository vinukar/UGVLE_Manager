from __future__ import annotations

import json
import hashlib
import hmac
import logging
import os
import smtplib
import sqlite3
from contextlib import contextmanager
import time
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse, urlunparse
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from dotenv import load_dotenv
from flask import Flask, jsonify, request, send_from_directory

try:
    from pywebpush import webpush
except Exception:  # Push is optional until dependencies and VAPID keys are configured.
    webpush = None

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

APP_NAME = "UGVLE Manager"
MOODLE_URL = os.getenv("MOODLE_URL", "https://ugvle.ucsc.cmb.ac.lk").rstrip("/")
EXTENSION_SYNC_KEY = os.getenv("EXTENSION_SYNC_KEY", "").strip()
APP_TIMEZONE = os.getenv("APP_TIMEZONE", "Asia/Colombo")
DB_PATH_VALUE = os.getenv("DATABASE_PATH", str(BASE_DIR / "data" / "ugvle.sqlite3"))
DB_PATH = Path(DB_PATH_VALUE)
if DB_PATH_VALUE != ":memory:" and not DB_PATH.is_absolute():
    DB_PATH = BASE_DIR / DB_PATH
APP_USERNAME = os.getenv("APP_USERNAME", "").strip()
APP_PASSWORD = os.getenv("APP_PASSWORD", "").strip()

SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USERNAME = os.getenv("SMTP_USERNAME", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", SMTP_USERNAME).strip()
SMTP_TO = os.getenv("SMTP_TO", "").strip()
SMTP_USE_TLS = os.getenv("SMTP_USE_TLS", "true").lower() in {"1", "true", "yes", "on"}

VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "").strip()
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "").strip()
VAPID_CLAIMS_EMAIL = os.getenv("VAPID_CLAIMS_EMAIL", "mailto:admin@localhost").strip()

TZ = ZoneInfo(APP_TIMEZONE)
app = Flask(__name__, static_folder="static")
app.config["JSON_SORT_KEYS"] = False
app.config["MAX_CONTENT_LENGTH"] = 1024 * 1024
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("ugvle_manager")
DB_PATH.parent.mkdir(parents=True, exist_ok=True)


@contextmanager
def db():
    conn = sqlite3.connect(DB_PATH, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS courses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_key TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                url TEXT DEFAULT '',
                last_seen INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_key TEXT UNIQUE,
                title TEXT NOT NULL,
                course TEXT DEFAULT '',
                kind TEXT NOT NULL DEFAULT 'task',
                due_at INTEGER,
                url TEXT DEFAULT '',
                description TEXT DEFAULT '',
                done INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS timetable (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course TEXT NOT NULL,
                day_of_week INTEGER NOT NULL,
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                venue TEXT DEFAULT '',
                note TEXT DEFAULT '',
                source TEXT NOT NULL DEFAULT 'manual',
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS announcements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_key TEXT UNIQUE NOT NULL,
                course TEXT DEFAULT '',
                subject TEXT NOT NULL,
                message TEXT DEFAULT '',
                posted_at INTEGER,
                url TEXT DEFAULT '',
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS changes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                announcement_id INTEGER NOT NULL,
                change_type TEXT NOT NULL,
                summary TEXT NOT NULL,
                details TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at INTEGER NOT NULL,
                FOREIGN KEY(announcement_id) REFERENCES announcements(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint TEXT UNIQUE NOT NULL,
                subscription_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notification_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_key TEXT NOT NULL,
                reminder_window TEXT NOT NULL,
                sent_at INTEGER NOT NULL,
                UNIQUE(event_key, reminder_window)
            );
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )


def now_ts() -> int:
    return int(time.time())


def local_iso(ts: int | None) -> str | None:
    if not ts:
        return None
    return datetime.fromtimestamp(int(ts), TZ).isoformat()


def moodle_url(value: str) -> str:
    value = str(value or "").strip()
    if not value:
        return ""
    if value.startswith(("https://", "http://")):
        return value
    return urljoin(MOODLE_URL + "/", value.lstrip("/"))




def as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return default


def upsert_event(conn: sqlite3.Connection, source_key: str, title: str, course: str,
                 kind: str, due_at: int, url: str = "", description: str = "") -> None:
    conn.execute(
        """INSERT INTO events(source_key,title,course,kind,due_at,url,description,updated_at)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(source_key) DO UPDATE SET title=excluded.title, course=excluded.course,
           kind=excluded.kind, due_at=excluded.due_at, url=excluded.url,
           description=excluded.description, updated_at=excluded.updated_at""",
        (source_key, title, course, kind, due_at or None, url or "", description or "", now_ts()),
    )








def get_meta(key: str, default: str = "") -> str:
    with db() as conn:
        row = conn.execute("SELECT value FROM app_meta WHERE key=?", (key,)).fetchone()
        return str(row["value"]) if row else default


def row_event(row: sqlite3.Row) -> dict[str, Any]:
    result = dict(row)
    result["done"] = bool(result.get("done"))
    result["due_iso"] = local_iso(result.get("due_at"))
    result["hours_left"] = round((result["due_at"] - now_ts()) / 3600, 1) if result.get("due_at") else None
    return result


def notification_payload(title: str, body: str, url: str = "/") -> dict[str, str]:
    return {"title": title, "body": body, "url": url}


def send_push(payload: dict[str, str]) -> int:
    if not (webpush and VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY):
        return 0
    sent = 0
    with db() as conn:
        subscriptions = conn.execute("SELECT id,endpoint,subscription_json FROM push_subscriptions").fetchall()
    for row in subscriptions:
        try:
            private_key = VAPID_PRIVATE_KEY
            if private_key and not os.path.isabs(private_key):
                candidate = BASE_DIR / private_key
                if candidate.exists():
                    private_key = str(candidate)
            webpush(
                subscription_info=json.loads(row["subscription_json"]),
                data=json.dumps(payload),
                vapid_private_key=private_key,
                vapid_claims={"sub": VAPID_CLAIMS_EMAIL},
            )
            sent += 1
        except Exception as exc:
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            logger.warning("Push delivery failed (%s): %s", status_code, exc)
            if status_code in (404, 410):
                with db() as conn:
                    conn.execute("DELETE FROM push_subscriptions WHERE id=?", (row["id"],))
    return sent


def send_email(subject: str, body: str) -> bool:
    if not all((SMTP_HOST, SMTP_FROM, SMTP_TO)):
        return False
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = SMTP_FROM
    message["To"] = SMTP_TO
    message.set_content(body)
    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as server:
            if SMTP_USE_TLS:
                server.starttls()
            if SMTP_USERNAME:
                server.login(SMTP_USERNAME, SMTP_PASSWORD)
            server.send_message(message)
        return True
    except Exception:
        logger.exception("Could not send reminder email")
        return False


def notify_once(event: sqlite3.Row, window: str) -> None:
    base_key = str(event["source_key"] or f"manual:{event['id']}")
    event_key = f"{base_key}:{event['due_at']}"
    with db() as conn:
        already_sent = conn.execute("SELECT 1 FROM notification_log WHERE event_key=? AND reminder_window=?", (event_key, window)).fetchone()
    if already_sent:
        return
    due_text = datetime.fromtimestamp(event["due_at"], TZ).strftime("%a %d %b, %I:%M %p")
    body = f"{event['title']} ({event['course'] or 'Course'}) is due {due_text}."
    payload = notification_payload("Upcoming academic deadline", body, event["url"] or "/")
    push_count = send_push(payload)
    email_sent = send_email("UGVLE reminder: " + str(event["title"]), body)
    # Do not mark a reminder delivered when neither channel is configured/available.
    if push_count or email_sent:
        with db() as conn:
            try:
                conn.execute("INSERT INTO notification_log(event_key,reminder_window,sent_at) VALUES(?,?,?)",
                             (event_key, window, now_ts()))
            except sqlite3.IntegrityError:
                pass


def run_reminders() -> None:
    current = now_ts()
    with db() as conn:
        rows = conn.execute("SELECT * FROM events WHERE done=0 AND due_at>?", (current,)).fetchall()
    for event in rows:
        hours_left = (int(event["due_at"]) - current) / 3600
        if 23 <= hours_left <= 24:
            notify_once(event, "24h")
        elif 1 <= hours_left <= 2:
            notify_once(event, "2h")
        elif 0 < hours_left <= 1:
            notify_once(event, "1h")


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
    if request.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    if request.path == "/api/extension/sync":
        origin = request.headers.get("Origin", "")
        if origin.startswith("chrome-extension://") and len(origin) < 100:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-UGVLE-Extension-Key"
            response.headers["Access-Control-Max-Age"] = "600"
    return response


def protect_remote_access() -> None:
    @app.before_request
    def _auth_guard():
        if request.path == "/api/extension/sync":
            return None
        if request.method in {"POST", "PATCH", "DELETE", "PUT"}:
            origin = request.headers.get("Origin")
            if origin and urlparse(origin).netloc.lower() != request.host.lower():
                return jsonify({"error": "Cross-origin request blocked."}), 403
        if APP_USERNAME and APP_PASSWORD:
            auth = request.authorization
            if not auth or auth.username != APP_USERNAME or auth.password != APP_PASSWORD:
                return jsonify({"error": "Authentication required. Set the app username and password in .env."}), 401, {
                    "WWW-Authenticate": 'Basic realm="UGVLE Manager"'
                }
        else:
            remote = request.remote_addr or ""
            if remote not in {"127.0.0.1", "::1", "localhost"}:
                return jsonify({"error": "Remote access is disabled until APP_USERNAME and APP_PASSWORD are configured."}), 403


@app.get("/")
def index():
    return send_from_directory(BASE_DIR / "static", "index.html")


@app.get("/sw.js")
def service_worker():
    response = send_from_directory(BASE_DIR / "static", "sw.js")
    response.headers["Service-Worker-Allowed"] = "/"
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/favicon.svg")
def favicon():
    return send_from_directory(BASE_DIR / "static", "favicon.svg")


@app.get("/api/status")
def api_status():
    return jsonify({
        "app_name": APP_NAME,
        "moodle_url": MOODLE_URL,
        "extension_sync_enabled": bool(EXTENSION_SYNC_KEY),
        "last_sync": as_int(get_meta("last_sync")) or None,
        "last_sync_iso": local_iso(as_int(get_meta("last_sync")) or None),
        "last_sync_note": get_meta("last_sync_note", "No extension sync received yet."),
        "smtp_configured": bool(SMTP_HOST and SMTP_FROM and SMTP_TO),
        "push_configured": bool(webpush and VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY),
        "timezone": APP_TIMEZONE,
    })


def safe_moodle_link(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    parsed = urlparse(urljoin(MOODLE_URL + "/", raw))
    if parsed.scheme != "https" or parsed.hostname != urlparse(MOODLE_URL).hostname:
        return ""
    if parsed.username or parsed.password or parsed.port not in (None, 443):
        return ""
    blocked = {"sesskey", "token", "wstoken", "password", "pass", "sid", "sessionid", "key"}
    query = [(key, val) for key, val in parse_qsl(parsed.query, keep_blank_values=True)
             if key.lower() not in blocked]
    return urlunparse(parsed._replace(query=urlencode(query), fragment=""))[:1000]


def capture_key(kind: str, item: dict[str, Any]) -> str:
    identity = str(item.get("external_id") or item.get("url") or "|".join(
        str(item.get(key, "")) for key in ("title", "subject", "course")
    ))
    digest = hashlib.sha256(identity.encode("utf-8", "ignore")).hexdigest()[:32]
    return f"extension:{kind}:{digest}"


@app.route("/api/extension/sync", methods=["POST", "OPTIONS"])
def extension_sync():
    if request.method == "OPTIONS":
        return ("", 204)
    supplied = request.headers.get("X-UGVLE-Extension-Key", "")
    if not EXTENSION_SYNC_KEY or not hmac.compare_digest(supplied, EXTENSION_SYNC_KEY):
        return jsonify({"error": "Extension sync key is missing or invalid."}), 401

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Expected a JSON capture payload."}), 400
    lists = [payload.get(name, []) for name in ("courses", "events", "announcements")]
    if any(not isinstance(items, list) or len(items) > 500 for items in lists):
        return jsonify({"error": "Each capture list must contain at most 500 items."}), 400

    courses, events, announcements = lists
    captured_at = now_ts()
    counts = {"courses": 0, "events": 0, "announcements": 0}
    with db() as conn:
        for item in courses:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name", "")).strip()[:180]
            url = safe_moodle_link(item.get("url"))
            if not name:
                continue
            source_key = capture_key("course", item)
            conn.execute(
                "INSERT INTO courses(source_key,name,url,last_seen) VALUES(?,?,?,?) "
                "ON CONFLICT(source_key) DO UPDATE SET name=excluded.name,url=excluded.url,last_seen=excluded.last_seen",
                (source_key, name, url, captured_at),
            )
            counts["courses"] += 1

        for item in events:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title", "")).strip()[:180]
            due_at = as_int(item.get("due_at"))
            if due_at > 10_000_000_000:
                due_at //= 1000
            if not title or due_at <= 0:
                continue
            kind = str(item.get("kind", "moodle_event")).lower()
            if kind not in {"assignment", "quiz", "exam", "moodle_event"}:
                kind = "moodle_event"
            upsert_event(conn, capture_key("event", item), title,
                         str(item.get("course", "")).strip()[:180], kind, due_at,
                         safe_moodle_link(item.get("url")), str(item.get("description", ""))[:3000])
            counts["events"] += 1

        for item in announcements:
            if not isinstance(item, dict):
                continue
            subject = str(item.get("subject", "")).strip()[:240]
            if not subject:
                continue
            source_key = capture_key("announcement", item)
            conn.execute(
                "INSERT INTO announcements(source_key,course,subject,message,posted_at,url,created_at) "
                "VALUES(?,?,?,?,?,?,?) ON CONFLICT(source_key) DO UPDATE SET "
                "course=excluded.course,subject=excluded.subject,message=excluded.message,posted_at=excluded.posted_at,url=excluded.url",
                (source_key, str(item.get("course", "")).strip()[:180], subject,
                 str(item.get("message", "")).strip()[:5000], as_int(item.get("posted_at")) or None,
                 safe_moodle_link(item.get("url")), captured_at),
            )
            counts["announcements"] += 1

        conn.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('last_sync',?)", (str(captured_at),))
        conn.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('last_sync_note',?)",
                     (f"Synced {counts['courses']} courses, {counts['events']} dated activities and {counts['announcements']} announcements.",))
    return jsonify({"ok": True, "received": counts, "synced_at": captured_at})


@app.get("/api/dashboard")
def api_dashboard():
    current = now_ts()
    with db() as conn:
        events = conn.execute("SELECT * FROM events WHERE due_at IS NOT NULL AND due_at>? AND done=0 ORDER BY due_at LIMIT 12", (current - 86400,)).fetchall()
        overdue = conn.execute("SELECT COUNT(*) AS n FROM events WHERE due_at<=? AND done=0", (current,)).fetchone()["n"]
        total_upcoming = conn.execute("SELECT COUNT(*) AS n FROM events WHERE due_at>? AND done=0", (current,)).fetchone()["n"]
        today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0)
        day = today_start.weekday()
        lectures = conn.execute("SELECT * FROM timetable WHERE day_of_week=? ORDER BY start_time", (day,)).fetchall()
        pending = conn.execute("""SELECT c.*, a.subject, a.course, a.url, a.posted_at
                                 FROM changes c JOIN announcements a ON a.id=c.announcement_id
                                 WHERE c.status='pending' ORDER BY c.created_at DESC LIMIT 8""").fetchall()
        announcements = conn.execute("SELECT * FROM announcements ORDER BY posted_at DESC, id DESC LIMIT 6").fetchall()
        all_days = conn.execute("SELECT * FROM timetable ORDER BY day_of_week,start_time").fetchall()
    return jsonify({
        "events": [row_event(row) for row in events],
        "stats": {"due_soon": total_upcoming, "overdue": overdue, "lectures_today": len(lectures),
                  "pending_changes": len(pending)},
        "today_lectures": [dict(row) for row in lectures],
        "pending_changes": [{**dict(row), "details": json.loads(row["details"])} for row in pending],
        "announcements": [dict(row) for row in announcements],
        "timetable": [dict(row) for row in all_days],
        "today": datetime.now(TZ).date().isoformat(),
    })


@app.get("/api/events")
def api_events():
    with db() as conn:
        rows = conn.execute("SELECT * FROM events ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END,due_at ASC").fetchall()
    return jsonify([row_event(row) for row in rows])


@app.post("/api/events")
def create_event():
    data = request.get_json(force=True)
    title = str(data.get("title", "")).strip()
    if not title:
        return jsonify({"error": "A title is required."}), 400
    due_value = str(data.get("due_at", "")).strip()
    due_at = None
    if due_value:
        try:
            parsed = datetime.fromisoformat(due_value)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=TZ)
            due_at = int(parsed.timestamp())
        except ValueError:
            return jsonify({"error": "Invalid due date/time."}), 400
    with db() as conn:
        conn.execute("INSERT INTO events(source_key,title,course,kind,due_at,url,description,updated_at) VALUES(NULL,?,?,?,?,?,?,?)",
                     (title, str(data.get("course", "")).strip(), str(data.get("kind", "task")), due_at,
                      str(data.get("url", "")).strip(), str(data.get("description", "")).strip(), now_ts()))
        event_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    return jsonify({"id": event_id}), 201


@app.patch("/api/events/<int:event_id>")
def update_event(event_id: int):
    data = request.get_json(force=True)
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE id=?", (event_id,)).fetchone()
        if not row:
            return jsonify({"error": "Event not found."}), 404
        done = int(bool(data.get("done", row["done"])))
        conn.execute("UPDATE events SET done=?,updated_at=? WHERE id=?", (done, now_ts(), event_id))
    return jsonify({"ok": True, "done": bool(done)})


@app.delete("/api/events/<int:event_id>")
def delete_event(event_id: int):
    with db() as conn:
        conn.execute("DELETE FROM events WHERE id=? AND source_key IS NULL", (event_id,))
    return jsonify({"ok": True})


@app.get("/api/timetable")
def get_timetable():
    with db() as conn:
        rows = conn.execute("SELECT * FROM timetable ORDER BY day_of_week,start_time").fetchall()
    return jsonify([dict(row) for row in rows])


@app.post("/api/timetable")
def add_timetable():
    data = request.get_json(force=True)
    required = ["course", "day_of_week", "start_time", "end_time"]
    if any(not str(data.get(key, "")).strip() for key in required):
        return jsonify({"error": "Course, day, start time and end time are required."}), 400
    try:
        day = int(data["day_of_week"])
        if day < 0 or day > 6:
            raise ValueError
        start = datetime.strptime(str(data["start_time"]), "%H:%M").time()
        end = datetime.strptime(str(data["end_time"]), "%H:%M").time()
        if end <= start:
            raise ValueError
    except ValueError:
        return jsonify({"error": "Choose a valid day and a finish time later than the start time."}), 400
    with db() as conn:
        conn.execute("INSERT INTO timetable(course,day_of_week,start_time,end_time,venue,note,source,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                     (str(data["course"]).strip(), day, start.strftime("%H:%M"), end.strftime("%H:%M"),
                      str(data.get("venue", "")).strip(), str(data.get("note", "")).strip(), "manual", now_ts()))
        item_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    return jsonify({"id": item_id}), 201


@app.delete("/api/timetable/<int:item_id>")
def delete_timetable(item_id: int):
    with db() as conn:
        conn.execute("DELETE FROM timetable WHERE id=?", (item_id,))
    return jsonify({"ok": True})


@app.get("/api/announcements")
def get_announcements():
    with db() as conn:
        rows = conn.execute("SELECT * FROM announcements ORDER BY posted_at DESC,id DESC LIMIT 100").fetchall()
    return jsonify([dict(row) for row in rows])


@app.get("/api/changes")
def get_changes():
    with db() as conn:
        rows = conn.execute("""SELECT c.*,a.subject,a.course,a.url FROM changes c
                               JOIN announcements a ON a.id=c.announcement_id
                               WHERE c.status='pending' ORDER BY c.created_at DESC""").fetchall()
    return jsonify([{**dict(row), "details": json.loads(row["details"])} for row in rows])


@app.post("/api/changes/<int:change_id>/apply")
def apply_change(change_id: int):
    with db() as conn:
        row = conn.execute("SELECT c.*,a.course FROM changes c JOIN announcements a ON a.id=c.announcement_id WHERE c.id=?", (change_id,)).fetchone()
        if not row:
            return jsonify({"error": "Change not found."}), 404
        details = json.loads(row["details"])
        if row["change_type"] != "lecture_reschedule":
            return jsonify({"error": "This announcement needs manual review; it cannot be safely applied automatically."}), 409
        candidates = conn.execute("SELECT * FROM timetable WHERE day_of_week=?", (details["old_day"],)).fetchall()
        match = None
        course_text = (row["course"] or details.get("course") or "").lower()
        for candidate in candidates:
            if course_text and (course_text in candidate["course"].lower() or candidate["course"].lower() in course_text):
                if candidate["start_time"] == details["old_time"]:
                    match = candidate
                    break
        if not match:
            return jsonify({"error": "No matching timetable entry was found. Add or adjust the lecture manually; no schedule was changed."}), 409
        old_duration = datetime.strptime(match["end_time"], "%H:%M") - datetime.strptime(match["start_time"], "%H:%M")
        new_start = datetime.strptime(details["new_time"], "%H:%M")
        new_end = (new_start + old_duration).strftime("%H:%M")
        conn.execute("UPDATE timetable SET day_of_week=?,start_time=?,end_time=?,source='announcement',updated_at=? WHERE id=?",
                     (details["new_day"], details["new_time"], new_end, now_ts(), match["id"]))
        conn.execute("UPDATE changes SET status='applied' WHERE id=?", (change_id,))
    return jsonify({"ok": True, "message": "Timetable updated."})


@app.post("/api/changes/<int:change_id>/dismiss")
def dismiss_change(change_id: int):
    with db() as conn:
        conn.execute("UPDATE changes SET status='dismissed' WHERE id=?", (change_id,))
    return jsonify({"ok": True})


@app.get("/api/push/public-key")
def push_public_key():
    return jsonify({"public_key": VAPID_PUBLIC_KEY})


@app.post("/api/push/subscribe")
def push_subscribe():
    if not (webpush and VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY):
        return jsonify({"error": "Browser push is not configured. Generate VAPID keys and set them in .env."}), 400
    subscription = request.get_json(force=True)
    endpoint = str(subscription.get("endpoint", ""))
    if not endpoint:
        return jsonify({"error": "Invalid push subscription."}), 400
    with db() as conn:
        conn.execute("INSERT INTO push_subscriptions(endpoint,subscription_json,created_at) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET subscription_json=excluded.subscription_json",
                     (endpoint, json.dumps(subscription), now_ts()))
    return jsonify({"ok": True})


@app.post("/api/notifications/test")
def test_notifications():
    message = "UGVLE Manager notifications are configured correctly."
    push_count = send_push(notification_payload("UGVLE Manager test", message))
    email_sent = send_email("UGVLE Manager test notification", message)
    return jsonify({"push_deliveries": push_count, "email_sent": email_sent,
                    "note": "A browser must have an active push subscription. Email requires SMTP settings."})


def start_scheduler() -> BackgroundScheduler:
    scheduler = BackgroundScheduler(timezone=APP_TIMEZONE, daemon=True)
    scheduler.add_job(run_reminders, "interval", minutes=15, id="reminders", max_instances=1,
                      coalesce=True, replace_existing=True)
    scheduler.start()
    return scheduler


init_db()
protect_remote_access()
_scheduler = None
if os.getenv("UGVLE_DISABLE_SCHEDULER") != "1" and (os.getenv("WERKZEUG_RUN_MAIN") == "true" or not os.getenv("WERKZEUG_RUN_MAIN")):
    try:
        _scheduler = start_scheduler()
    except Exception:
        logger.exception("Could not start background scheduler")


if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "5000"))
    app.run(host=host, port=port, debug=False, threaded=True)
