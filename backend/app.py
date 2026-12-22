import os
import csv
import gzip
import hashlib
import ipaddress
import io
import json
import math
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, localcontext
from functools import wraps
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import sympy as sp
from flask import Flask, jsonify, request, send_from_directory, session
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.exceptions import HTTPException, NotFound
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash
from teaching import can_manage_student, assign_student, assign_student_teachers, checked_teacher_ids, student_teacher_ids, list_teachers, delete_teacher, unassigned_students, add_student_teacher, add_teacher_students, remove_student_teacher

from auth_storage import (
    INTEGRITY_ERRORS,
    ScheduleReservationConflict,
    active_schedule_reservation_keys,
    contact_message_counts,
    consume_speed_training_attempt,
    consume_security_rate_limit,
    create_parent_access_token,
    create_contact_message,
    create_user,
    delete_contact_message,
    delete_student,
    disable_parent_access_token,
    generate_temporary_password,
    get_site_prices,
    get_schedule_snapshot,
    get_student_credentials,
    get_user_by_email,
    get_user_by_id,
    init_auth_db,
    list_contact_messages,
    list_students,
    mark_task_for_review,
    parent_access_by_token,
    progress_for_user,
    progress_by_id,
    student_notifications,
    read_student_notifications,
    public_user,
    record_site_pageview,
    record_speed_training_result,
    record_progress,
    reset_course_task_records,
    resolve_review_tasks_for_user,
    release_schedule_reservations,
    register_speed_training_attempt,
    register_auth_db,
    review_tasks_for_user,
    score_teacher_reviewed_progress,
    save_schedule_snapshot,
    reset_user_password,
    revoke_user_auth,
    speed_training_leaderboard,
    speed_training_history,
    student_speed_training_results,
    site_analytics_summary,
    site_analytics_today,
    sync_admin_user,
    touch_parent_access,
    touch_last_login,
    update_contact_message_deleted_state,
    update_contact_message_read_state,
    update_site_prices,
    update_student,
    update_review_task_resolution,
)
from calculators.solver import (
    binomial_calculation,
    bernoulli,
    bernoulli_plot,
    line_and_circle,
    line_and_circle_plot,
    lines_angle,
    lines_angle_plot,
    poly_solve,
    styczna,
    styczna_plot,
    two_circles,
    two_circles_plot,
)

def production_secret_key():
    configured = os.environ.get("SECRET_KEY", "").strip()
    unsafe_values = {
        "",
        "dev-only-change-before-render",
        "change-this-before-production",
    }

    if configured not in unsafe_values:
        return configured

    if os.environ.get("RENDER"):
        raise RuntimeError("Ustaw bezpieczną zmienną SECRET_KEY w usłudze Render.")

    return secrets.token_urlsafe(48)


app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
app.config.update(
    SECRET_KEY=production_secret_key(),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE=os.environ.get("SESSION_COOKIE_SAMESITE", "Lax"),
    SESSION_COOKIE_SECURE=os.environ.get("SESSION_COOKIE_SECURE", "false").lower() == "true",
    AUTH_TOKEN_MAX_AGE=int(os.environ.get("AUTH_TOKEN_MAX_AGE", str(60 * 60 * 24))),
    AUTH_REMEMBER_MAX_AGE=int(os.environ.get("AUTH_REMEMBER_MAX_AGE", str(60 * 60 * 24 * 300))),
    PERMANENT_SESSION_LIFETIME=timedelta(days=300),
    MAX_CONTENT_LENGTH=int(os.environ.get("MAX_CONTENT_LENGTH", str(32 * 1024))),
)
register_auth_db(app)

CALCULATORS_ENABLED = os.environ.get("CALCULATORS_ENABLED", "true").lower() == "true"
RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").lower() == "true"
CONTACT_FORM_MIN_SECONDS = float(os.environ.get("CONTACT_FORM_MIN_SECONDS", "2"))
COURSE_ASSET_ROOT = os.path.realpath(
    os.path.join(os.path.dirname(__file__), "..", "zadania", "kurs")
)

TRAINING_LEVEL_BY_STUDENT_LEVEL = {
    "egzamin_osmoklasisty": "eo",
    "matura_podstawowa": "mp",
    "matura_rozszerzona": "mr",
}
TASK_PATH_SEGMENT_BY_STUDENT_LEVEL = {
    "egzamin_osmoklasisty": "eo",
    "matura_podstawowa": "mp",
    "matura_rozszerzona": "mr",
}
SAFE_TASK_FILE_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
PHONE_NUMBER_RE = re.compile(r"^\+?[0-9().\s-]+$")
SCHEDULE_SHEET_URL = (
    "https://docs.google.com/spreadsheets/d/e/"
    "2PACX-1vSxNVJJM5pZVmVLJzDV-O9FCdWj1DaA1JGeKVvlIuwVSdi9rtGsvUfbJR66tHpSbMsqueDkooTyyvXN/"
    "pub?gid=0&single=true&output=csv"
)
SCHEDULE_CACHE_TTL_SECONDS = 120
SCHEDULE_STALE_SECONDS = 15 * 60
SCHEDULE_RETRY_SECONDS = 30
SCHEDULE_MAX_BYTES = 64 * 1024
_schedule_cache_lock = threading.Lock()
_schedule_refresh_lock = threading.Lock()
_schedule_cache = {"rows": None, "updated_at": 0.0, "retry_at": 0.0}

_rate_limit_buckets = defaultdict(deque)
_rate_limit_lock = threading.Lock()
_last_rate_limit_cleanup = 0.0


def normalize_ip(value):
    text = str(value or "").strip()

    try:
        parsed = ipaddress.ip_address(text)

        if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped:
            return str(parsed.ipv4_mapped)

        return parsed.compressed
    except ValueError:
        return text or "unknown"


def client_ip():
    return normalize_ip(request.remote_addr)


ANALYTICS_EXCLUDED_IPS = frozenset(
    normalize_ip(value)
    for value in (
        "194.181.243.108",
        *os.environ.get("ANALYTICS_EXCLUDED_IPS", "").split(","),
    )
    if str(value).strip()
)


def analytics_ip_is_excluded():
    return client_ip() in ANALYTICS_EXCLUDED_IPS


def token_fingerprint(token):
    return hashlib.sha256(str(token or "").encode("utf-8")).hexdigest()[:20]


def default_rate_limit_key():
    token = bearer_token()

    if token:
        return f"auth:{token_fingerprint(token)}"

    board_token=request.headers.get('X-Board-Access','')
    if request.path.startswith('/api/boards') and re.fullmatch(r'[A-Za-z0-9_-]{43}',board_token):
        return f'board:{token_fingerprint(board_token)}'

    return f"ip:{client_ip()}"


def contact_rate_limit_key():
    return f"contact:{client_ip()}"


def login_rate_limit_key():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email") or "").strip().lower()

    return f"login:{client_ip()}:{token_fingerprint(email)}"


def parent_rate_limit_key():
    data = request.get_json(silent=True) or {}

    return f"parent:{client_ip()}:{token_fingerprint(data.get('token'))}"


def analytics_rate_limit_key():
    return f"analytics:{client_ip()}"


def enforce_rate_limit(limit, window_seconds, scope, key):
    global _last_rate_limit_cleanup

    if not RATE_LIMIT_ENABLED:
        return None

    now = time.monotonic()
    bucket_key = (scope, key)

    with _rate_limit_lock:
        bucket = _rate_limit_buckets[bucket_key]
        cutoff = now - window_seconds

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= limit:
            retry_after = max(1, math.ceil(window_seconds - (now - bucket[0])))
            response = api_error("Zbyt wiele żądań. Spróbuj ponownie później.", 429)
            response[0].headers["Retry-After"] = str(retry_after)
            return response

        bucket.append(now)

        if now - _last_rate_limit_cleanup > 300:
            stale = [
                item_key
                for item_key, timestamps in _rate_limit_buckets.items()
                if not timestamps or timestamps[-1] <= now - 86400
            ]

            for item_key in stale:
                _rate_limit_buckets.pop(item_key, None)

            _last_rate_limit_cleanup = now

    return None


def rate_limit(limit, window_seconds, scope, key_func=default_rate_limit_key):
    def decorator(handler):
        @wraps(handler)
        def wrapper(*args, **kwargs):
            blocked = enforce_rate_limit(
                limit=limit,
                window_seconds=window_seconds,
                scope=scope,
                key=key_func(),
            )

            if blocked:
                return blocked

            return handler(*args, **kwargs)

        return wrapper

    return decorator


def persistent_rate_limit(limit, window_seconds, scope, key_func=default_rate_limit_key):
    def decorator(handler):
        @wraps(handler)
        def wrapper(*args, **kwargs):
            if not RATE_LIMIT_ENABLED:
                return handler(*args, **kwargs)

            allowed, retry_after = consume_security_rate_limit(
                scope=scope,
                key=key_func(),
                limit=limit,
                window_seconds=window_seconds,
            )

            if not allowed:
                response = api_error("Zbyt wiele żądań. Spróbuj ponownie później.", 429)
                response[0].headers["Retry-After"] = str(retry_after)
                return response

            return handler(*args, **kwargs)

        return wrapper

    return decorator


def require_calculators_enabled(handler):
    @wraps(handler)
    def wrapper(*args, **kwargs):
        if not CALCULATORS_ENABLED:
            return api_error("Kalkulatory są obecnie wyłączone.", 404)

        return handler(*args, **kwargs)

    return wrapper


def finite_number(value, minimum=-1_000_000, maximum=1_000_000):
    number = float(value)

    if not math.isfinite(number) or number < minimum or number > maximum:
        raise ValueError("Liczba jest poza dozwolonym zakresem.")

    return number


def validate_calculator_list(values, maximum_length=10):
    if not isinstance(values, list) or len(values) > maximum_length:
        raise ValueError("Nieprawidłowa liczba elementów.")

    return values


def bootstrap_auth_db():
    init_auth_db()

    admin_email = os.environ.get("ADMIN_EMAIL")
    admin_password = os.environ.get("ADMIN_PASSWORD")

    if not admin_email:
        return

    user, created = sync_admin_user(admin_email, admin_password)

    print("Baza danych jest gotowa.")
    print(f"Admin: {user['email']}")

    if created:
        print("Konto admina zostało utworzone.")
    elif admin_password:
        print("Hasło admina zostało zsynchronizowane ze zmienną ADMIN_PASSWORD.")


with app.app_context():
    bootstrap_auth_db()


def allowed_origins():
    configured = os.environ.get(
        "ALLOWED_ORIGINS",
        ",".join([
            "http://127.0.0.1:8000",
            "http://localhost:8000",
            "http://127.0.0.1:5000",
            "http://localhost:5000",
            "https://deltasigma.pl",
            "https://www.deltasigma.pl",
            "https://karolmusiol.github.io",
        ]),
    )

    return {origin.strip() for origin in configured.split(",") if origin.strip()}


@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin")

    if origin in allowed_origins():
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers.add("Vary", "Origin")

    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-Board-Access, If-None-Match"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN" if request.path == '/admin.html' else "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

    private_board_image = request.endpoint in {'whiteboard.download','whiteboard_admin.download'} and response.status_code in {200,304}
    if request.path.startswith("/api/") and not request.path.startswith("/api/course-assets/") and not private_board_image:
        response.headers["Cache-Control"] = "no-store, max-age=0"

    accepts_gzip = "gzip" in request.headers.get("Accept-Encoding", "").lower()
    response_length = response.calculate_content_length() or 0

    if (
        accepts_gzip
        and response.mimetype == "application/json"
        and not response.direct_passthrough
        and response_length >= 1024
        and "Content-Encoding" not in response.headers
    ):
        compressed = gzip.compress(response.get_data(), compresslevel=5)
        response.set_data(compressed)
        response.headers["Content-Encoding"] = "gzip"
        response.headers["Content-Length"] = str(len(compressed))
        response.headers.add("Vary", "Accept-Encoding")

    return response


def payload():
    return request.get_json(silent=True) or {}


def api_error(message, status=400):
    return jsonify({"error": message}), status


def message_counts_payload():
    return {
        "all": contact_message_counts(),
        "prospect": contact_message_counts("prospect"),
        "parent": contact_message_counts("parent"),
        "failed_signup": contact_message_counts("failed_signup"),
    }


@app.before_request
def apply_global_rate_limit():
    if request.method == "OPTIONS":
        return None

    if request.path.startswith(("/api/boards/", "/api/admin/boards/")) and request.path.endswith("/live"):
        return enforce_rate_limit(limit=1800, window_seconds=60, scope="whiteboard-live", key=default_rate_limit_key())

    if request.method=='POST' and re.fullmatch(r'/api/(?:admin/)?boards/[A-Za-z0-9_-]{8,64}/(?:objects|move|style)',request.path):
        return enforce_rate_limit(limit=1200,window_seconds=60,scope='whiteboard-write',key=default_rate_limit_key())

    return enforce_rate_limit(
        limit=300,
        window_seconds=60,
        scope="global",
        key=default_rate_limit_key(),
    )


@app.errorhandler(413)
def request_too_large(_error):
    return api_error("Przesłane dane są zbyt duże.", 413)


def auth_serializer():
    return URLSafeTimedSerializer(app.config["SECRET_KEY"], salt="delta-sigma-auth")


def training_attempt_serializer():
    return URLSafeTimedSerializer(
        app.config["SECRET_KEY"],
        salt="delta-sigma-speed-training",
    )


def create_auth_token(user, remember=False):
    return auth_serializer().dumps({
        "user_id": user["id"],
        "role": user["role"],
        "auth_version": int(user.get("auth_version") or 1),
        "remember": remember is True,
    })


def bearer_token():
    header = request.headers.get("Authorization", "")

    if not header.lower().startswith("bearer "):
        return None

    return header.split(" ", 1)[1].strip()


def user_from_token(token):
    if not token:
        return None

    try:
        data = auth_serializer().loads(token, max_age=max(
            app.config["AUTH_TOKEN_MAX_AGE"], app.config["AUTH_REMEMBER_MAX_AGE"]
        ))
        max_age = app.config["AUTH_REMEMBER_MAX_AGE"] if data.get("remember") is True else app.config["AUTH_TOKEN_MAX_AGE"]
        auth_serializer().loads(token, max_age=max_age)
    except (BadSignature, SignatureExpired):
        return None

    user_id = data.get("user_id")

    if not user_id:
        return None

    user = get_user_by_id(user_id)

    if not user:
        return None

    if int(data.get("auth_version") or 0) != int(user.get("auth_version") or 1):
        return None

    return user


def safe(handler):
    try:
        return handler()
    except KeyError as exc:
        return api_error(f"Brakuje pola: {exc.args[0]}")
    except INTEGRITY_ERRORS:
        return api_error("Taki użytkownik już istnieje.")
    except (TypeError, ValueError):
        return api_error("Nieprawidłowe dane wejściowe.")
    except HTTPException:
        raise
    except Exception:
        app.logger.exception("Nieobsłużony błąd API")
        return api_error("Nie udało się obsłużyć żądania.", 500)


def wants_plot(data):
    return bool(data.get("include_plot"))


def current_user():
    token_user = user_from_token(bearer_token())

    if token_user:
        return token_user

    user_id = session.get("user_id")

    if user_id:
        user = get_user_by_id(user_id)

        if (
            user
            and int(session.get("auth_version") or 0)
            == int(user.get("auth_version") or 1)
        ):
            return user

    return None


def require_auth(handler):
    @wraps(handler)
    def wrapper(*args, **kwargs):
        user = current_user()

        if not user:
            return api_error("Musisz się zalogować.", 401)

        if not user["is_active"]:
            session.clear()
            return api_error("Konto jest nieaktywne.", 403)

        return handler(user, *args, **kwargs)

    return wrapper


def require_admin(handler):
    @wraps(handler)
    @require_auth
    def wrapper(user, *args, **kwargs):
        if user["role"] != "admin":
            return api_error("Brak uprawnień administratora.", 403)

        return handler(user, *args, **kwargs)

    return wrapper


def require_staff(handler):
    @wraps(handler)
    @require_auth
    def wrapper(user, *args, **kwargs):
        if user["role"] not in {"admin", "teacher"}:
            return api_error("Brak uprawnień nauczyciela.", 403)
        return handler(user, *args, **kwargs)
    return wrapper


def require_student_staff(handler):
    @wraps(handler)
    @require_staff
    def wrapper(user, *args, **kwargs):
        if user["role"] == "teacher":
            student_id = kwargs.get("user_id")
            if student_id is None:
                from auth_storage import execute
                table = "task_progress" if "/progress/" in request.path else "task_review_items"
                row = execute(f"SELECT user_id FROM {table} WHERE id=?", (kwargs.get("item_id"),)).fetchone()
                student_id = row["user_id"] if row else None
            if not can_manage_student(user, student_id):
                return api_error("Brak dostępu do ucznia.", 403)
        return handler(user, *args, **kwargs)
    return wrapper


def validate_password(password):
    if len(password or "") < 8:
        raise ValueError("Hasło musi mieć co najmniej 8 znaków.")


def validate_phone_number(value):
    phone = str(value or "").strip()
    digit_count = len(re.sub(r"\D", "", phone))

    if (
        not phone
        or len(phone) > 25
        or not PHONE_NUMBER_RE.fullmatch(phone)
        or not 9 <= digit_count <= 15
    ):
        raise ValueError("Podaj prawidłowy numer telefonu.")

    return phone


def validated_task_data(data, user):
    item = dict(data or {})
    source_id = str(item.get("source_id") or "").strip()
    file_name = str(item.get("file") or "").strip()
    task_id = str(item.get("task_id") or "").strip()

    if (
        not source_id.startswith("zadania/")
        or not source_id.endswith(".json")
        or ".." in source_id
        or "\\" in source_id
        or "://" in source_id
    ):
        raise ValueError("Nieprawidłowe źródło zadania.")

    if not SAFE_TASK_FILE_RE.fullmatch(file_name):
        raise ValueError("Nieprawidłowa nazwa pliku zadania.")

    if task_id != f"{source_id}:{file_name}":
        raise ValueError("Niespójny identyfikator zadania.")

    if user.get("role") == "student":
        expected_segment = TASK_PATH_SEGMENT_BY_STUDENT_LEVEL.get(user.get("level"))

        if expected_segment and f"/{expected_segment}/" not in f"/{source_id}":
            raise ValueError("Zadanie nie należy do poziomu ucznia.")

        item["level"] = user.get("level")

    item["source_id"] = source_id
    item["file"] = file_name
    item["task_id"] = task_id

    if source_id.startswith("zadania/kurs/") and user.get("role")=="student" and user.get("learning_mode")=="school":
        raise ValueError("Konto przygotowania szkolnego nie ma dostępu do kursu.")
    if source_id.startswith("zadania/kurs/") and not has_full_course_access(user):
        manifest = read_course_json(source_id.removeprefix("zadania/kurs/"))
        if not isinstance(manifest, list) or not any(
            task.get("file") == file_name and is_homework_task(task) for task in manifest
        ):
            raise ValueError("Brak dostępu do części głównej kursu.")

    return item


def has_full_course_access(user):
    return user.get("role") in {"admin", "teacher"} or user.get("learning_mode")!="school" and bool(user.get("full_course_access"))


def is_homework_task(task):
    return isinstance(task, dict) and (task.get("coursePart") or task.get("section")) in {
        "praca_domowa", "zadania_powtorkowe"
    }


def read_course_json(asset_path):
    path = os.path.realpath(os.path.join(COURSE_ASSET_ROOT, asset_path))
    if not path.startswith(COURSE_ASSET_ROOT + os.sep) or not path.endswith(".json"):
        return None
    try:
        with open(path, encoding="utf-8") as source:
            return json.load(source)
    except (OSError, ValueError):
        return None


def true_false_answers(task):
    if not isinstance(task, dict) or task.get("type") == "multi":
        return []
    answer = task.get("answer")
    text = "".join(map(str, answer)) if isinstance(answer, list) else str(answer or "")
    options = task.get("options") or []
    if len(text) < 2 or not re.fullmatch(r"[PF]+", text):
        return []
    if task.get("type") != "true_false" and any(not re.fullmatch(r"[PF]+", str(option)) for option in options):
        return []
    return list(text)


def true_false_progress_score(task, progress):
    answers = true_false_answers(task)
    if not answers:
        return None
    maximum = len(answers) if len(answers) > 2 else 1
    if progress.get("result") == "video" or progress.get("video_viewed"):
        return {"result": "video", "earned_points": 0, "max_points": maximum}
    submitted = str(progress.get("submitted_answer") or "").strip()
    if not re.fullmatch(r"[PF,\s]+", submitted):
        return None
    selected = re.sub(r"[,\s]", "", submitted)
    if len(selected) != len(answers):
        return None
    correct = sum(actual == expected for actual, expected in zip(selected, answers))
    earned = correct if len(answers) > 2 else int(correct == len(answers))
    result = "good" if earned == maximum else "medium" if earned else "bad"
    if result == "good" and (progress.get("hint_used") or progress.get("answer_shown")):
        result = "medium"
    return {"result": result, "earned_points": earned, "max_points": maximum}


def pending_teacher_test_score(task, progress):
    if not task or task.get("teacherGraded") is not True or task.get("activityType") != "test":
        return None
    if progress.get("teacher_graded_at"):
        return None
    return {"result": "bad", "earned_points": None, "max_points": task.get("maxPoints") or 1,
            "teacher_review_pending": True}


def rescore_true_false_progress(progress):
    manifests = {}
    result = []
    for item in progress:
        source = str(item.get("source_id") or "")
        if not source.startswith("zadania/kurs/"):
            result.append(item)
            continue
        # Load each lesson once, even when its history contains many attempts.
        if source not in manifests:
            tasks = read_course_json(source.removeprefix("zadania/kurs/"))
            manifests[source] = {task.get("file"): task for task in tasks if isinstance(task, dict)} if isinstance(tasks, list) else {}
        task = manifests[source].get(item.get("file"))
        # A former automatic test score is provisional until a teacher reviews it.
        score = pending_teacher_test_score(task, item) or true_false_progress_score(task, item)
        result.append({**item, **score} if score else item)
    return result


def parent_course_lessons(level, progress):
    segment = TASK_PATH_SEGMENT_BY_STUDENT_LEVEL.get(level)
    if not segment:
        return []

    latest_results = {}
    for item in progress:
        key = (item.get("source_id"), item.get("file"))
        if key not in latest_results:
            latest_results[key] = item.get("result")

    level_root = os.path.join(COURSE_ASSET_ROOT, segment)
    try:
        lesson_directories = [
            entry for entry in os.scandir(level_root)
            if entry.is_dir() and re.fullmatch(r"lekcja_(\d+)", entry.name)
        ]
    except OSError:
        return []

    lessons = []
    for directory in sorted(lesson_directories, key=lambda entry: int(entry.name.split("_")[-1])):
        for manifest_name in sorted(os.listdir(directory.path)):
            if not manifest_name.endswith(".json"):
                continue
            asset_path = f"{segment}/{directory.name}/{manifest_name}"
            manifest = read_course_json(asset_path)
            if not isinstance(manifest, list):
                continue

            tasks = []
            for task in manifest:
                if not is_homework_task(task) or not SAFE_TASK_FILE_RE.fullmatch(str(task.get("file") or "")):
                    continue
                item = {key: task[key] for key in (
                    "file", "title", "topic", "coursePart", "maxPoints", "contextFile", "type",
                ) if key in task}
                source_id = f"zadania/kurs/{asset_path}"
                if latest_results.get((source_id, item["file"])) in {"bad", "medium"}:
                    item.update({key: task[key] for key in ("answer", "acceptedAnswers", "inputs") if key in task})
                item["coursePart"] = task.get("coursePart") or task.get("section")
                tasks.append(item)
            if not tasks:
                continue

            lessons.append({
                "number": int(directory.name.split("_")[-1]),
                "title": str(tasks[0].get("topic") or "").capitalize(),
                "source_id": f"zadania/kurs/{asset_path}",
                "tasks": tasks,
            })
            break

    return lessons


def homework_asset_references(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from homework_asset_references(item)
    elif isinstance(value, dict):
        for item in value.values():
            yield from homework_asset_references(item)


def homework_asset_allowed(asset_path):
    directory, name = os.path.split(asset_path)
    # Only files referenced by homework metadata are accessible, including image alternatives.
    names = {name}
    if name.endswith(".webp"):
        names.add(name[:-5] + ".png")
    try:
        manifests = os.listdir(os.path.join(COURSE_ASSET_ROOT, directory))
    except OSError:
        return False
    for manifest_name in manifests:
        if not manifest_name.endswith(".json"):
            continue
        tasks = read_course_json(f"{directory}/{manifest_name}")
        if isinstance(tasks, list) and any(
            is_homework_task(task) and names.intersection(homework_asset_references(task))
            for task in tasks
        ):
            return True
    return False


def course_asset_allowed_for_user(asset_path, user):
    parts = [part for part in str(asset_path or "").split("/") if part]

    if not parts or str(asset_path).startswith("/") or "\\" in str(asset_path) or any(part in {".", ".."} for part in parts):
        return False

    if user.get("role") in {"admin", "teacher"}:
        return True

    if user.get("learning_mode")=="school":
        return False

    expected_segment = TASK_PATH_SEGMENT_BY_STUDENT_LEVEL.get(user.get("level"))

    if not expected_segment or parts[0] != expected_segment:
        return False
    return has_full_course_access(user) or asset_path.endswith(".json") or homework_asset_allowed(asset_path)


def student_payload(user):
    item = public_user(user)

    if item:
        item["role"] = "student"
        item['teacher_ids']=student_teacher_ids(item['id'])

    return item


def training_level_for_user(user):
    return TRAINING_LEVEL_BY_STUDENT_LEVEL.get(user.get("level"), "eo")


def training_attempt_parameters(data, user):
    level = str(data.get("level") or "eo").strip().lower()
    topic = str(data.get("topic") or "all").strip().lower()
    difficulty = str(data.get("difficulty") or "1").strip()
    round_seconds = int(data.get("round_seconds") or 0)

    if user.get("role") == "student":
        level = training_level_for_user(user)

    if level not in {"eo", "mp", "mr"}:
        raise ValueError("Nieprawidłowy poziom treningu.")

    if not re.fullmatch(r"[a-z0-9_-]{1,80}", topic):
        raise ValueError("Nieprawidłowy temat treningu.")

    if difficulty not in {"1", "2", "3", "mixed"}:
        raise ValueError("Nieprawidłowy poziom trudności.")

    if round_seconds != 120:
        raise ValueError("Nieprawidłowy czas rundy.")

    return {
        "level": level,
        "topic": topic,
        "difficulty": difficulty,
        "round_seconds": round_seconds,
    }


def analytics_identifier(value):
    identifier = str(value or "").strip()

    if not 8 <= len(identifier) <= 100:
        raise ValueError("Nieprawidłowy identyfikator analityczny.")

    if not all(character.isalnum() or character in "-_:" for character in identifier):
        raise ValueError("Nieprawidłowy identyfikator analityczny.")

    return hashlib.sha256(
        f"{app.config['SECRET_KEY']}:{identifier}".encode("utf-8")
    ).hexdigest()


def analytics_path(value):
    path = urlsplit(str(value or "")).path.strip()

    if not path or path == "/index.html":
        return "/"

    if (
        not path.startswith("/")
        or len(path) > 180
        or "\x00" in path
        or "\\" in path
        or ".." in path
    ):
        raise ValueError("Nieprawidłowa ścieżka strony.")

    return path.rstrip("/") or "/"


def analytics_referrer_host(value):
    host = str(value or "").strip().lower()

    if len(host) > 160 or any(character in host for character in "/\\?#"):
        return ""

    return host


def analytics_campaign_value(value):
    text = str(value or "").strip().lower()

    if len(text) > 80:
        return ""

    if not all(character.isalnum() or character in "-_." for character in text):
        return ""

    return text


def request_looks_like_bot():
    user_agent = request.headers.get("User-Agent", "").lower()
    markers = (
        "bot",
        "crawler",
        "spider",
        "slurp",
        "lighthouse",
        "headless",
        "preview",
    )

    return any(marker in user_agent for marker in markers)


class ScheduleTermUnavailableError(ValueError):
    pass


def normalize_schedule_term_text(value):
    return " ".join(str(value or "").split())


def schedule_term_key(day, slot_time):
    normalized_day = normalize_schedule_term_text(day).casefold()
    normalized_time = normalize_schedule_term_text(slot_time).casefold()

    if not normalized_day or not normalized_time:
        return ""

    return f"{normalized_day}\x1f{normalized_time}"


def schedule_term_label(day, slot_time):
    return " ".join(
        part
        for part in (
            normalize_schedule_term_text(day),
            normalize_schedule_term_text(slot_time),
        )
        if part
    )


def available_schedule_slots(rows):
    slots = {}

    for row in rows[1:]:
        if not row:
            continue

        slot_time = row[0] if row else ""

        for column_index, cell in enumerate(row[1:], start=1):
            if cell:
                continue

            day = rows[0][column_index] if column_index < len(rows[0]) else ""
            key = schedule_term_key(day, slot_time)
            label = schedule_term_label(day, slot_time)

            if key and label:
                slots[key] = {
                    "key": key,
                    "label": label,
                }

    return slots


def selected_schedule_reservations(values, rows):
    if values in (None, "", []):
        return []

    if not isinstance(values, list) or not 1 <= len(values) <= 3:
        raise ValueError("Wybierz od jednego do trzech terminów.")

    slots = available_schedule_slots(rows)
    slots_by_label = {
        normalize_schedule_term_text(slot["label"]).casefold(): slot
        for slot in slots.values()
    }
    selected = []
    selected_keys = set()

    for value in values:
        label = normalize_schedule_term_text(value)

        if not label or len(label) > 160:
            raise ValueError("Nieprawidłowy termin.")

        slot = slots_by_label.get(label.casefold())

        if not slot or slot["key"] in selected_keys:
            raise ScheduleTermUnavailableError

        selected.append(dict(slot))
        selected_keys.add(slot["key"])

    return selected


def schedule_with_reservation_blocks(rows):
    reserved_keys = active_schedule_reservation_keys()

    if not reserved_keys:
        return rows

    result = [list(row) for row in rows]

    for row_index in range(1, len(result)):
        for column_index in range(1, len(result[row_index])):
            if result[row_index][column_index]:
                continue

            key = schedule_term_key(result[0][column_index], result[row_index][0])

            if key in reserved_keys:
                result[row_index][column_index] = "zarezerwowany"

    return result


def normalize_schedule_rows(csv_text):
    rows = [
        [cell.strip() for cell in row]
        for row in csv.reader(io.StringIO(csv_text))
        if any(cell.strip() for cell in row)
    ]

    if len(rows) < 2 or len(rows[0]) < 2:
        raise ValueError("Terminarz nie zawiera terminów.")

    width = len(rows[0])
    if any(len(row) != width for row in rows):
        raise ValueError("Terminarz ma nieprawidłowy układ danych.")

    return rows


def refresh_schedule_rows():
    try:
        sheet_request = Request(
            SCHEDULE_SHEET_URL,
            headers={
                "Accept": "text/csv",
                "User-Agent": "DeltaSigmaSchedule/1.0",
            },
        )

        with urlopen(sheet_request, timeout=8) as response:
            raw_csv = response.read(SCHEDULE_MAX_BYTES + 1)

        if len(raw_csv) > SCHEDULE_MAX_BYTES:
            raise ValueError("Terminarz jest zbyt duży.")

        rows = normalize_schedule_rows(raw_csv.decode("utf-8-sig"))
    except (OSError, UnicodeDecodeError, ValueError):
        with _schedule_cache_lock:
            _schedule_cache["retry_at"] = time.monotonic() + SCHEDULE_RETRY_SECONDS
        raise

    try:
        save_schedule_snapshot(rows, time.time())
    except Exception:
        app.logger.warning("Nie udało się zapisać kopii terminarza.", exc_info=True)
    with _schedule_cache_lock:
        _schedule_cache["rows"] = rows
        _schedule_cache["updated_at"] = time.monotonic()
        _schedule_cache["retry_at"] = 0.0
    return rows


def refresh_schedule_in_background():
    try:
        with app.app_context():
            refresh_schedule_rows()
    except (OSError, UnicodeDecodeError, ValueError):
        app.logger.warning("Nie udało się odświeżyć terminarza w tle.")
    finally:
        _schedule_refresh_lock.release()


def restore_schedule_snapshot():
    try:
        snapshot = get_schedule_snapshot()
        if not snapshot:
            return
        rows = snapshot.get("rows")
        age = time.time() - float(snapshot["fetched_at"])
        if not math.isfinite(age) or not 0 <= age < SCHEDULE_STALE_SECONDS:
            return
        if not isinstance(rows, list) or len(rows) < 2 or not isinstance(rows[0], list) or len(rows[0]) < 2:
            return
        if any(not isinstance(row, list) or len(row) != len(rows[0]) or
               any(not isinstance(cell, str) for cell in row) for row in rows):
            return
        _schedule_cache["rows"] = rows
        _schedule_cache["updated_at"] = time.monotonic() - age
    except Exception:
        app.logger.warning("Nie udało się odczytać kopii terminarza.", exc_info=True)


def schedule_rows(force_refresh=False, allow_stale=True):
    if not force_refresh:
        with _schedule_cache_lock:
            if _schedule_cache["rows"] is None:
                restore_schedule_snapshot()
            cached_rows = _schedule_cache["rows"]
            age = time.monotonic() - _schedule_cache["updated_at"]
            retry_at = _schedule_cache["retry_at"]
        if cached_rows and age < SCHEDULE_CACHE_TTL_SECONDS:
            return cached_rows
        # Only the public preview may use a recent snapshot; booking always fetches Google.
        if cached_rows and allow_stale and age < SCHEDULE_STALE_SECONDS:
            if time.monotonic() >= retry_at and _schedule_refresh_lock.acquire(blocking=False):
                try:
                    threading.Thread(target=refresh_schedule_in_background, daemon=True).start()
                except RuntimeError:
                    _schedule_refresh_lock.release()
            return cached_rows

    with _schedule_refresh_lock:
        with _schedule_cache_lock:
            cached_rows = _schedule_cache["rows"]
            age = time.monotonic() - _schedule_cache["updated_at"]
        if cached_rows and not force_refresh and age < SCHEDULE_CACHE_TTL_SECONDS:
            return cached_rows
        try:
            return refresh_schedule_rows()
        except (OSError, UnicodeDecodeError, ValueError):
            if allow_stale and cached_rows:
                return cached_rows
            raise


@app.get("/")
def root():
    return jsonify({"status": "ok", "service": "delta-sigma-calculators"})


@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.get("/api/site/prices")
@rate_limit(120, 60, "site-prices")
def api_site_prices():
    return jsonify({
        "prices": get_site_prices(),
    })


@app.get("/api/schedule")
@rate_limit(120, 60, "schedule")
def api_schedule():
    try:
        return jsonify({"schedule": schedule_with_reservation_blocks(schedule_rows())})
    except (OSError, UnicodeDecodeError, ValueError):
        return api_error("Nie udało się wczytać terminarza.", 502)


@app.post("/api/analytics/pageview")
@rate_limit(240, 60, "analytics-minute", analytics_rate_limit_key)
@rate_limit(6000, 24 * 60 * 60, "analytics-day", analytics_rate_limit_key)
def api_analytics_pageview():
    def handler():
        origin = request.headers.get("Origin")

        if origin not in allowed_origins():
            return "", 204

        if request_looks_like_bot():
            return "", 204

        if analytics_ip_is_excluded():
            return "", 204

        user = current_user()

        if user and user["role"] == "admin":
            return "", 204

        data = request.get_json(force=True, silent=True) or {}
        device_type = str(data.get("device_type") or "desktop").strip().lower()

        if device_type not in {"mobile", "tablet", "desktop"}:
            device_type = "desktop"

        record_site_pageview(
            path=analytics_path(data.get("path")),
            visitor_hash=analytics_identifier(data.get("visitor_id")),
            session_hash=analytics_identifier(data.get("session_id")),
            referrer_host=analytics_referrer_host(data.get("referrer_host")),
            device_type=device_type,
            campaign={
                "source": analytics_campaign_value(data.get("utm_source")),
                "medium": analytics_campaign_value(data.get("utm_medium")),
                "campaign": analytics_campaign_value(data.get("utm_campaign")),
                "content": analytics_campaign_value(data.get("utm_content")),
                "landing_path": analytics_path(
                    data.get("utm_landing_path") or data.get("path")
                ),
            },
        )

        return jsonify({"ok": True}), 201

    return safe(handler)


@app.post("/api/auth/login")
@persistent_rate_limit(10, 10 * 60, "login-account", login_rate_limit_key)
@persistent_rate_limit(30, 60, "login-ip", lambda: f"login-ip:{client_ip()}")
def api_login():
    def handler():
        data = payload()
        email = data["email"]
        password = data["password"]
        user = get_user_by_email(email)

        if not user or not check_password_hash(user["password_hash"], password):
            return api_error("Nieprawidłowy e-mail albo hasło.", 401)

        if not user["is_active"]:
            return api_error("Konto jest nieaktywne.", 403)

        session.clear()
        session["user_id"] = user["id"]
        session["role"] = user["role"]
        session["auth_version"] = int(user.get("auth_version") or 1)
        session.permanent = data.get("remember") is True
        touch_last_login(user["id"])

        refreshed_user = get_user_by_id(user["id"])

        return jsonify({
            "user": public_user(refreshed_user),
            "token": create_auth_token(refreshed_user, remember=session.permanent),
        })

    return safe(handler)


@app.post("/api/auth/logout")
def api_logout():
    user = current_user()

    if user:
        revoke_user_auth(user["id"])

    session.clear()

    return jsonify({"ok": True})


@app.get("/api/auth/me")
def api_me():
    user = current_user()

    if not user or not user["is_active"]:
        return jsonify({"authenticated": False})

    return jsonify({
        "authenticated": True,
        "user": public_user(user),
    })


@app.get("/api/admin/teachers")
@require_admin
def api_admin_teachers(_admin):
    return jsonify(teachers=list_teachers(),default_teacher_id=_admin['id'])


@app.post("/api/admin/teachers")
@require_admin
def api_admin_create_teacher(_admin):
    def handler():
        data = payload()
        if 'teacher_id' in data or 'teacher_ids' in data:
            return api_error('Nauczycieli można przypisać tylko uczniowi.')
        password = data.get("password") or generate_temporary_password()
        validate_password(password)
        if not str(data.get("display_name") or "").strip():
            return api_error("Podaj imię i nazwisko nauczyciela.")
        teacher = create_user(data.get("email"), data["display_name"], password, role="teacher", level=None)
        return jsonify(teacher=public_user(teacher), temporary_password=password), 201
    return safe(handler)


@app.post('/api/admin/teachers/<int:user_id>/students')
@require_admin
def api_admin_assign_teacher_student(_admin,user_id):
    def handler():
        data=payload()
        if 'student_ids' in data:
            if set(data) != {'student_ids'}:return api_error('Nieprawidłowe dane przypisania.')
            students=add_teacher_students(user_id,data['student_ids'])
            return jsonify(students=[student_payload(student) for student in students])
        student_id=data.get('student_id')
        if type(student_id) is not int:return api_error('Wybierz ucznia.')
        student=add_student_teacher(student_id,user_id)
        if not student:return api_error('Nie znaleziono ucznia.',404)
        return jsonify(student=student_payload(student))
    return safe(handler)


@app.delete('/api/admin/teachers/<int:user_id>/students/<int:student_id>')
@require_admin
def api_admin_unassign_teacher_student(_admin, user_id, student_id):
    def handler():
        teacher = get_user_by_id(user_id)
        if not teacher or teacher['role'] not in {'teacher', 'admin'}:
            return api_error('Nie znaleziono nauczyciela.', 404)
        return jsonify(student=student_payload(remove_student_teacher(student_id, user_id)))
    return safe(handler)


@app.get('/api/admin/teachers/<int:user_id>/credentials')
@require_admin
@rate_limit(60, 60, 'admin-teacher-credentials')
def api_admin_teacher_credentials(_admin, user_id):
    from auth_storage import decrypt_credential
    teacher = get_user_by_id(user_id)
    if not teacher or teacher['role'] != 'teacher':
        return api_error('Nie znaleziono nauczyciela.', 404)
    return jsonify(teacher=public_user(teacher), password=decrypt_credential(teacher.get('password_ciphertext')) or None)


@app.get('/api/teacher/unassigned-students')
@require_staff
def api_teacher_unassigned_students(_user):
    return jsonify(students=unassigned_students())


@app.post('/api/teacher/students/<int:user_id>/assign')
@require_staff
def api_teacher_assign_student(user,user_id):
    def handler():
        if payload():return api_error('Nieprawidłowe dane przypisania.')
        student=add_student_teacher(user_id,user['id'],only_unassigned=True)
        if not student:return api_error('Uczeń został już przypisany lub nie jest dostępny.',409)
        return jsonify(student=student_payload(student))
    return safe(handler)


@app.patch("/api/admin/teachers/<int:user_id>")
@require_admin
def api_admin_update_teacher(_admin, user_id):
    def handler():
        from auth_storage import execute, get_db, db_bool, encrypt_credential
        from werkzeug.security import generate_password_hash
        teacher = get_user_by_id(user_id)
        if not teacher or teacher["role"] != "teacher":
            return api_error("Nie znaleziono nauczyciela.", 404)
        data = payload()
        if set(data) - {'is_active', 'password'}:
            return api_error('Nieprawidłowe dane konta nauczyciela.')
        if "password" in data:
            validate_password(data["password"])
        if "is_active" in data:
            if type(data["is_active"]) is not bool:
                return api_error("Nieprawidłowy status konta.")
            execute("UPDATE users SET is_active=?,auth_version=auth_version+1 WHERE id=?", (db_bool(data["is_active"]), user_id))
        if "password" in data:
            execute("UPDATE users SET password_hash=?,password_ciphertext=?,auth_version=auth_version+1 WHERE id=? AND role='teacher'",(generate_password_hash(data["password"]),encrypt_credential(data['password']),user_id))
        get_db().commit()
        return jsonify(teacher=public_user(get_user_by_id(user_id)))
    return safe(handler)


@app.delete("/api/admin/teachers/<int:user_id>")
@require_admin
def api_admin_delete_teacher(_admin, user_id):
    teacher = get_user_by_id(user_id)
    if not teacher or teacher["role"] != "teacher":
        return api_error("Nie znaleziono nauczyciela.", 404)
    return jsonify(deleted=delete_teacher(user_id))


@app.post('/api/admin/teachers/<int:user_id>/password')
@require_admin
def api_admin_reset_teacher_password(_admin,user_id):
    def handler():
        from auth_storage import execute,get_db,encrypt_credential
        from werkzeug.security import generate_password_hash
        teacher=get_user_by_id(user_id)
        if not teacher or teacher['role']!='teacher':return api_error('Nie znaleziono nauczyciela.',404)
        password=generate_temporary_password()
        execute("UPDATE users SET password_hash=?,password_ciphertext=?,auth_version=auth_version+1 WHERE id=? AND role='teacher'",(generate_password_hash(password),encrypt_credential(password),user_id))
        get_db().commit()
        return jsonify(teacher=public_user(get_user_by_id(user_id)),temporary_password=password)
    return safe(handler)


@app.get("/api/admin/students")
@require_staff
def api_admin_students(_admin):
    return jsonify({
        "students": list_students(_admin["id"] if _admin["role"] == "teacher" else None),
    })


@app.get('/api/admin/students/<int:user_id>')
@require_student_staff
def api_admin_student_summary(_admin, user_id):
    students=list_students(student_id=user_id)
    if not students:return api_error('Nie znaleziono ucznia.',404)
    return jsonify(student=students[0])


@app.get("/api/admin/students/<int:user_id>/credentials")
@require_student_staff
@rate_limit(60, 60, "admin-student-credentials")
def api_admin_student_credentials(_admin, user_id):
    credentials = get_student_credentials(user_id)

    if not credentials:
        return api_error("Nie znaleziono ucznia.", 404)

    return jsonify({
        "student": student_payload(credentials["student"]),
        "password": credentials["password"] or None,
        "parent_access": credentials["parent_access"],
        "parent_access_token": credentials["parent_access_token"] or None,
        "parent_access_needs_reissue": credentials["parent_access_needs_reissue"],
    })


@app.get("/api/admin/site-prices")
@require_admin
def api_admin_site_prices(_admin):
    return jsonify({
        "prices": get_site_prices(),
    })


@app.patch("/api/admin/site-prices")
@require_admin
def api_admin_update_site_prices(_admin):
    def handler():
        return jsonify({
            "prices": update_site_prices(payload().get("prices") or payload()),
        })

    return safe(handler)


@app.get("/api/admin/analytics/today")
@require_admin
@rate_limit(60, 60, "admin-analytics")
def api_admin_analytics_today(_admin):
    return jsonify(site_analytics_today())


@app.get("/api/admin/analytics")
@require_admin
@rate_limit(60, 60, "admin-analytics")
def api_admin_analytics(_admin):
    requested_days = request.args.get("days", "30")

    try:
        days = int(requested_days)
    except (TypeError, ValueError):
        days = 30

    if days not in {7, 30, 90}:
        days = 30

    return jsonify(site_analytics_summary(days))


@app.get("/api/admin/contact-messages")
@require_admin
def api_admin_contact_messages(_admin):
    box = request.args.get("box", "inbox")
    origin = request.args.get("origin", "prospect")

    if box not in ("inbox", "trash"):
        box = "inbox"

    if origin not in ("prospect", "parent", "failed_signup"):
        origin = "prospect"

    return jsonify({
        "messages": list_contact_messages(box=box, origin=origin),
        "counts": message_counts_payload(),
    })


@app.get("/api/admin/contact-message-counts")
@require_admin
def api_admin_contact_message_counts(_admin):
    return jsonify({"counts": message_counts_payload()})


@app.patch("/api/admin/contact-messages/<int:message_id>")
@require_admin
def api_admin_update_contact_message(_admin, message_id):
    def handler():
        data = payload()
        item = None

        if "is_deleted" in data:
            item = update_contact_message_deleted_state(message_id, data.get("is_deleted", True))

        if "is_read" in data:
            item = update_contact_message_read_state(message_id, data.get("is_read", True))

        if not item:
            return api_error("Nie znaleziono wiadomości.", 404)

        return jsonify({
            "message": item,
            "counts": message_counts_payload(),
        })

    return safe(handler)


@app.delete("/api/admin/contact-messages/<int:message_id>")
@require_admin
def api_admin_delete_contact_message(_admin, message_id):
    def handler():
        item = delete_contact_message(message_id)

        if not item:
            return api_error("Nie znaleziono wiadomości.", 404)

        return jsonify({
            "message": item,
            "counts": message_counts_payload(),
        })

    return safe(handler)


@app.delete("/api/admin/contact-messages/<int:message_id>/schedule-reservations")
@require_admin
def api_admin_release_schedule_reservations(_admin, message_id):
    def handler():
        released_terms = release_schedule_reservations(message_id)

        if released_terms is None:
            return api_error("Nie znaleziono wiadomości.", 404)

        return jsonify({
            "released_terms": released_terms,
        })

    return safe(handler)


@app.post("/api/admin/students")
@require_staff
def api_admin_create_student(_admin):
    def handler():
        data = payload()
        if _admin["role"] == "teacher" and set(data) - {"email", "display_name", "password", "level", "learning_mode"}:
            return api_error("Nauczyciel nie może zmieniać dostępu do konta.", 403)
        password = data.get("password") or generate_temporary_password()

        validate_password(password)

        if not str(data.get("display_name") or "").strip():
            return api_error("Podaj imię i nazwisko ucznia.")
        if 'teacher_ids' in data and 'teacher_id' in data:raise ValueError('Podaj jedną listę nauczycieli.')
        teacher_ids=data.get('teacher_ids',[data.get('teacher_id',_admin['id'])]) if _admin['role']=='admin' else [_admin['id']]
        teacher_ids=checked_teacher_ids(teacher_ids)
        student = create_user(
            email=data.get("email"),
            display_name=data["display_name"],
            password=password,
            role="student",
            level=data.get("level") or "matura_podstawowa",
            is_active=data.get("is_active", True),
            teacher_ids=teacher_ids,
            learning_mode=data.get("learning_mode","course"),
        )
        _access, parent_token = create_parent_access_token(student["id"])

        return jsonify({
            "student": student_payload(student),
            "temporary_password": password,
            "parent_access_token": parent_token,
        }), 201

    return safe(handler)


@app.patch("/api/admin/students/<int:user_id>")
@require_student_staff
def api_admin_update_student(_admin, user_id):
    def handler():
        data = payload()
        if _admin["role"] == "teacher" and set(data) - {"display_name", "level"}:
            return api_error("Tylko administrator może zmieniać dostęp lub przypisanie ucznia.", 403)
        if 'teacher_ids' in data and 'teacher_id' in data:
            raise ValueError('Podaj jedną listę nauczycieli.')
        if 'teacher_ids' in data:
            assign_student_teachers(user_id,data['teacher_ids'])
        elif "teacher_id" in data:
            assign_student(user_id, data["teacher_id"])
        student = update_student(user_id, data)

        if not student:
            return api_error("Nie znaleziono ucznia.", 404)

        return jsonify({
            "student": student_payload(student),
        })

    return safe(handler)


@app.delete("/api/admin/students/<int:user_id>")
@require_admin
def api_admin_delete_student(_admin, user_id):
    deleted = delete_student(user_id)

    if not deleted:
        return api_error("Nie znaleziono ucznia.", 404)

    return jsonify({
        "deleted": student_payload(deleted),
    })


@app.post("/api/admin/students/<int:user_id>/password")
@require_admin
def api_admin_reset_student_password(_admin, user_id):
    def handler():
        data = payload()
        password = data.get("password") or generate_temporary_password()

        validate_password(password)
        student = reset_user_password(user_id, password)

        if not student:
            return api_error("Nie znaleziono ucznia.", 404)

        return jsonify({
            "student": student_payload(student),
            "temporary_password": password,
        })

    return safe(handler)


@app.post("/api/admin/students/<int:user_id>/parent-access")
@require_admin
def api_admin_create_parent_access(_admin, user_id):
    def handler():
        replace = bool(payload().get("replace"))
        access, token = create_parent_access_token(user_id, replace=replace)

        if not access:
            return api_error("Nie znaleziono ucznia.", 404)

        return jsonify({
            "parent_access": access,
            "parent_access_token": token or None,
            "parent_access_needs_reissue": bool(not token),
        })

    return safe(handler)


@app.delete("/api/admin/students/<int:user_id>/parent-access")
@require_admin
def api_admin_disable_parent_access(_admin, user_id):
    student = get_user_by_id(user_id)

    if not student or student["role"] != "student":
        return api_error("Nie znaleziono ucznia.", 404)

    disabled = disable_parent_access_token(user_id)

    return jsonify({
        "disabled": disabled,
    })


@app.get("/api/admin/students/<int:user_id>/progress")
@require_student_staff
def api_admin_student_progress(_admin, user_id):
    student = get_user_by_id(user_id)

    if not student or student["role"] != "student":
        return api_error("Nie znaleziono ucznia.", 404)

    data = {
        "student": student_payload(student),
        "progress": rescore_true_false_progress(progress_for_user(user_id)),
    }
    if request.args.get("include_review_tasks") == "1":
        data["review_tasks"] = review_tasks_for_user(user_id)
    return jsonify(data)


@app.get("/api/admin/students/<int:user_id>/speed-training")
@require_student_staff
def api_admin_student_speed_training(_admin, user_id):
    student = get_user_by_id(user_id)
    if not student or student["role"] != "student":
        return api_error("Nie znaleziono ucznia.", 404)
    before = request.args.get("before")
    if before is not None and (not re.fullmatch(r"[1-9][0-9]{0,18}", before) or int(before) > 2**63 - 1):
        return api_error("Nieprawidłowa strona wyników.")
    return jsonify(student_speed_training_results(user_id, int(before) if before is not None else None))


@app.post("/api/admin/task-catalog")
@require_staff
def api_admin_task_catalog(_admin):
    data = payload()
    sources = data.get("sources") if isinstance(data, dict) else None
    if not isinstance(sources, list) or not sources or len(sources) > 64:
        return api_error("Podaj od 1 do 64 katalogów zadań.")
    if any(not isinstance(item, str) for item in sources):
        return api_error("Nieprawidłowy katalog zadań.")

    root = os.path.realpath(os.path.dirname(COURSE_ASSET_ROOT))
    catalog = []
    for source in dict.fromkeys(sources):
        if not re.fullmatch(r"zadania/(?:kurs/)?(?:mp|mr|eo)/[A-Za-z0-9_./-]+\.json", source):
            return api_error("Nieprawidłowy katalog zadań.")
        relative = source.removeprefix("zadania/")
        if any(part in {".", ".."} for part in relative.split("/")):
            return api_error("Nieprawidłowy katalog zadań.")
        path = os.path.realpath(os.path.join(root, relative))
        if not path.startswith(root + os.sep):
            return api_error("Nieprawidłowy katalog zadań.")
        try:
            with open(path, encoding="utf-8") as manifest:
                tasks = json.load(manifest)
        except (OSError, ValueError):
            return api_error("Nie udało się wczytać katalogu zadań.", 404)
        if not isinstance(tasks, list) or any(not isinstance(task, dict) for task in tasks):
            return api_error("Nieprawidłowy format katalogu zadań.")
        catalog.append({"path": source, "tasks": tasks})

    return jsonify({"catalog": catalog})


@app.get("/api/admin/students/<int:user_id>/review-tasks")
@require_student_staff
def api_admin_student_review_tasks(_admin, user_id):
    student = get_user_by_id(user_id)

    if not student or student["role"] != "student":
        return api_error("Nie znaleziono ucznia.", 404)

    return jsonify({
        "student": student_payload(student),
        "review_tasks": review_tasks_for_user(user_id),
    })


@app.patch("/api/admin/students/<int:user_id>/review-tasks")
@require_student_staff
def api_admin_resolve_student_review_tasks(_admin, user_id):
    student = get_user_by_id(user_id)
    if not student or student["role"] != "student":
        return api_error("Nie znaleziono ucznia.", 404)

    data = payload()
    item_ids = data.get("resolve_ids") if isinstance(data, dict) else None
    if (not isinstance(item_ids, list) or not 1 <= len(item_ids) <= 1000
            or any(type(item_id) is not int or not 0 < item_id <= 2**53 - 1 for item_id in item_ids)):
        return api_error("Podaj prawidłową listę zadań do odznaczenia.")

    resolved = resolve_review_tasks_for_user(user_id, list(dict.fromkeys(item_ids)))
    return jsonify({"resolved_count": resolved, "review_tasks": review_tasks_for_user(user_id)})


@app.delete("/api/admin/students/<int:user_id>/progress")
@require_student_staff
def api_admin_reset_student_progress(_admin, user_id):
    def handler():
        student = get_user_by_id(user_id)

        if not student or student["role"] != "student":
            return api_error("Nie znaleziono ucznia.", 404)

        data = payload()
        source_id = str(data.get("source_id") or "").strip()
        files = data.get("files")

        if not source_id.startswith("zadania/kurs/") or not source_id.endswith(".json"):
            return api_error("Nieprawidłowy identyfikator lekcji.")
        if not isinstance(files, list) or not files or len(files) > 100:
            return api_error("Podaj listę zadań do zresetowania.")

        manifest = read_course_json(source_id.removeprefix("zadania/kurs/"))
        available_files = {
            str(item.get("file") or "")
            for item in (manifest if isinstance(manifest, list) else [])
            if isinstance(item, dict)
        }
        normalized_files = list(dict.fromkeys(str(file_name or "").strip() for file_name in files))

        if any(not file_name or file_name not in available_files for file_name in normalized_files):
            return api_error("Lista zawiera zadanie spoza wskazanej lekcji.")

        deleted = reset_course_task_records(user_id, source_id, normalized_files)

        return jsonify({
            "student": student_payload(student),
            "source_id": source_id,
            "files": normalized_files,
            "deleted": deleted,
        })

    return safe(handler)


@app.patch("/api/admin/review-tasks/<int:item_id>")
@require_student_staff
def api_admin_update_review_task(_admin, item_id):
    def handler():
        data = payload()
        is_resolved = data.get("is_resolved", True)
        item = update_review_task_resolution(item_id, is_resolved)

        if not item:
            return api_error("Nie znaleziono zadania do omówienia.", 404)

        return jsonify({
            "review_task": item,
        })

    return safe(handler)


@app.patch("/api/admin/progress/<int:item_id>/score")
@require_student_staff
def api_admin_score_teacher_reviewed_progress(_admin, item_id):
    def handler():
        progress = progress_by_id(item_id)
        if not progress:
            return api_error("Nie znaleziono odpowiedzi do oceny.", 404)
        source = str(progress.get("source_id") or "")
        manifest = read_course_json(source.removeprefix("zadania/kurs/")) if source.startswith("zadania/kurs/") else []
        task = next((task for task in manifest if isinstance(task, dict) and task.get("file") == progress["file"]), None) if isinstance(manifest, list) else None
        if not task or task.get("teacherGraded") is not True:
            return api_error("To zadanie nie wymaga oceny nauczyciela.")
        item = score_teacher_reviewed_progress(
            item_id, payload().get("earned_points"), task.get("maxPoints") or 1,
            task.get("title") or task.get("label") or progress["file"],
        )

        if not item:
            return api_error("Nie znaleziono odpowiedzi oczekującej na ocenę.", 404)

        return jsonify({
            "progress": item,
        })

    return safe(handler)


@app.post("/api/admin/students/<int:user_id>/progress/score")
@require_student_staff
def api_admin_grade_unsubmitted_homework(_admin, user_id):
    def handler():
        student = get_user_by_id(user_id)
        if not student or student["role"] != "student":
            return api_error("Nie znaleziono ucznia.", 404)
        data = payload()
        source = str(data.get("source_id") or "")
        manifest = read_course_json(source.removeprefix("zadania/kurs/")) if source.startswith("zadania/kurs/") else []
        task = next((task for task in manifest if isinstance(task, dict) and task.get("file") == data.get("file")), None) if isinstance(manifest, list) else None
        if not task or task.get("teacherGraded") is not True or task.get("type") != "external_submission" or task.get("level") != student["level"]:
            return api_error("Nie znaleziono zadania do oceny w kursie ucznia.")
        score = float(data.get("earned_points"))
        max_points = float(task.get("maxPoints") or 1)
        if not math.isfinite(score) or not score.is_integer() or score < 0 or score > max_points:
            return api_error("Podaj całkowitą liczbę punktów w zakresie zadania.")
        progress = record_progress(user_id, {
            "task_id": f"{source}:{task['file']}", "source_id":source, "file":task["file"],
            "level":task["level"], "topic":task.get("topic"), "difficulty":task.get("difficulty"),
            "result":"bad", "max_points":max_points, "teacher_review_pending":True,
            "submitted_answer":"Rozwiązanie przekazane nauczycielowi poza stroną.",
        })
        graded = score_teacher_reviewed_progress(progress["id"], score, max_points, task.get("title") or task["file"])
        return jsonify({"progress":graded})
    return safe(handler)


@app.get("/api/notifications/me")
@require_auth
def api_student_notifications(user):
    return jsonify(student_notifications(user["id"]))


@app.patch("/api/notifications/me/read")
@require_auth
def api_read_student_notifications(user):
    def handler():
        through_id = payload().get("through_id")
        if not isinstance(through_id, int) or isinstance(through_id, bool) or through_id < 1:
            return api_error("Nieprawidłowy identyfikator powiadomienia.")
        read_student_notifications(user["id"], through_id)
        return jsonify(student_notifications(user["id"]))
    return safe(handler)


@app.post("/api/progress")
@rate_limit(90, 60, "progress-write")
@rate_limit(1500, 24 * 60 * 60, "progress-write-day")
@require_auth
def api_save_progress(user):
    def handler():
        data = validated_task_data(payload(), user)
        task = None

        if data["result"] not in {"good", "medium", "bad", "video"}:
            return api_error("Nieprawidłowy wynik zadania.")

        if data["source_id"].startswith("zadania/kurs/"):
            manifest = read_course_json(data["source_id"].removeprefix("zadania/kurs/"))
            items = manifest if isinstance(manifest, list) else []
            task = next((item for item in items if isinstance(item, dict) and item.get("file") == data["file"]), None)

            if not task:
                return api_error("Nie znaleziono zadania.")

        if data["result"] == "video":
            if not task:
                return api_error("Film z rozwiązaniem dotyczy zadań kursowych.")
            data["max_points"] = task.get("maxPoints") or 1
            data["earned_points"] = 0

        answers = true_false_answers(task)
        if answers:
            score = true_false_progress_score(task, data)
            if score:
                data.update(score)
            elif not str(data.get("submitted_answer") or "").strip() and data["result"] == "bad":
                data.update(earned_points=0, max_points=len(answers) if len(answers) > 2 else 1)
            else:
                return api_error("Zaznacz P lub F dla każdego stwierdzenia.")

        if task and task.get("teacherGraded") is True and data["result"] == "video" and task.get("externalSubmission") is True:
            data["teacher_review_pending"] = True
        elif task and task.get("teacherGraded") is True:
            if data["result"] == "video":
                return api_error("Odpowiedź opisowa wymaga oceny nauczyciela.")

            submitted_answer = str(data.get("submitted_answer") or "").strip()
            submitted_body = submitted_answer.split(":", 1)[-1].strip()
            inputs = task.get("inputs") if isinstance(task.get("inputs"), list) else []
            minimum_length = max(
                (int(item.get("minLength") or 1) for item in inputs if isinstance(item, dict)),
                default=1,
            )
            # Save unanswered timed-out proofs without inventing student text.
            unanswered_test = (
                task.get("activityType") == "test"
                and not submitted_body
                and data["result"] == "bad"
                and data.get("earned_points") == 0
            )
            if len(submitted_body) < minimum_length and not unanswered_test:
                return api_error("Wpisz pełne uzasadnienie przed wysłaniem odpowiedzi.")

            data["result"] = "bad"
            data["earned_points"] = None
            data["max_points"] = task.get("maxPoints") or 1
            data["teacher_review_pending"] = True

        progress = record_progress(user["id"], data)
        score = pending_teacher_test_score(task, progress) or true_false_progress_score(task, progress)
        if score:
            progress.update(score)

        return jsonify({
            "progress": progress,
        }), 201

    return safe(handler)


@app.post("/api/review-tasks")
@rate_limit(30, 60, "review-task-write")
@rate_limit(200, 24 * 60 * 60, "review-task-write-day")
@require_auth
def api_mark_review_task(user):
    def handler():
        data = validated_task_data(payload(), user)
        item, created = mark_task_for_review(user["id"], data)

        return jsonify({
            "review_task": item,
            "created": created,
        }), 201 if created else 200

    return safe(handler)


@app.post("/api/contact-messages")
@persistent_rate_limit(5, 60 * 60, "contact-hour", contact_rate_limit_key)
@persistent_rate_limit(20, 24 * 60 * 60, "contact-day", contact_rate_limit_key)
def api_create_contact_message():
    def handler():
        data = payload()

        if str(data.get("website") or "").strip():
            return jsonify({
                "message": {
                    "accepted": True,
                },
            }), 201

        started_at = data.get("form_started_at")

        if started_at not in (None, ""):
            elapsed_seconds = (time.time() * 1000 - float(started_at)) / 1000

            if 0 <= elapsed_seconds < CONTACT_FORM_MIN_SECONDS:
                return api_error("Formularz został wysłany zbyt szybko. Spróbuj ponownie.", 429)

        data["contact"] = validate_phone_number(data.get("contact"))
        full_name = " ".join(str(data.get("full_name") or "").split())
        if len(full_name) > 120:
            return api_error("Imię i nazwisko może mieć najwyżej 120 znaków.")
        if full_name:
            data["message"] = f"Imię i nazwisko: {full_name}\n{str(data.get('message') or '').strip()}".strip()
        reservations = []
        selected_terms = data.get("selected_terms")

        if selected_terms not in (None, "", []):
            try:
                fresh_schedule = schedule_rows(force_refresh=True, allow_stale=False)
            except (OSError, UnicodeDecodeError, ValueError):
                return api_error(
                    "Nie udało się potwierdzić dostępności terminu. Spróbuj ponownie.",
                    503,
                )

            try:
                reservations = selected_schedule_reservations(
                    selected_terms,
                    fresh_schedule,
                )
            except ScheduleTermUnavailableError:
                return api_error(
                    "Wybrany termin został już zajęty. Wybierz inny termin.",
                    409,
                )

            try:
                sessions_per_week = int(data.get("sessions_per_week_count"))
            except (TypeError, ValueError):
                sessions_per_week = 0

            if sessions_per_week not in {1, 2, 3}:
                return api_error(
                    "Wybierz od jednego do trzech zajęć w tygodniu.",
                    400,
                )

            if len(reservations) > sessions_per_week:
                return api_error(
                    "Wybrano więcej terminów niż zajęć w tygodniu. Zwiększ liczbę zajęć lub usuń nadmiarowe terminy w kroku 1.",
                    400,
                )

        try:
            item = create_contact_message(
                {
                    **data,
                    "origin": "prospect",
                    "user_id": None,
                },
                schedule_reservations=reservations,
            )
        except ScheduleReservationConflict:
            return api_error(
                "Wybrany termin został właśnie zajęty. Wybierz inny termin.",
                409,
            )

        return jsonify({
            "message": item,
            "reserved_terms": [reservation["label"] for reservation in reservations],
        }), 201

    return safe(handler)


@app.post("/api/signup-attempts")
@persistent_rate_limit(10, 60 * 60, "signup-attempt-hour", contact_rate_limit_key)
@persistent_rate_limit(30, 24 * 60 * 60, "signup-attempt-day", contact_rate_limit_key)
def api_create_failed_signup_attempt():
    def handler():
        data = payload()
        if str(data.get("website") or "").strip():
            return jsonify({"accepted": True}), 201

        try:
            elapsed_seconds = (time.time() * 1000 - float(data.get("form_started_at"))) / 1000
        except (TypeError, ValueError):
            return api_error("Nieprawidłowa próba zgłoszenia.", 400)
        if not math.isfinite(elapsed_seconds) or elapsed_seconds < CONTACT_FORM_MIN_SECONDS:
            return api_error("Nieprawidłowa próba zgłoszenia.", 400)

        fields = {
            "full_name": ("Imię i nazwisko", 120),
            "course": ("Poziom", 120),
            "sessions_per_week": ("Liczba zajęć w tygodniu", 1),
            "student_discord": ("Discord ucznia", 80),
            "message": ("Dodatkowe informacje", 500),
        }
        details = []
        for key, (label, limit) in fields.items():
            value = str(data.get(key) or "").strip()[:limit]
            if value:
                details.append(f"{label}: {value}")

        selected_terms = data.get("selected_terms")
        if isinstance(selected_terms, list):
            terms = [str(term).strip()[:80] for term in selected_terms[:3] if str(term).strip()]
            if terms:
                details.append(f"Wybrane terminy: {', '.join(terms)}")

        contact = str(data.get("contact") or "").strip()[:25]
        preferred_term = str(data.get("preferred_term") or "").strip()[:160]
        if not (details or contact or preferred_term):
            return api_error("Brak danych próby zgłoszenia.", 400)

        missing_labels = {
            "course": "poziom",
            "sessionsPerWeek": "liczba zajęć w tygodniu",
            "contact": "numer telefonu",
            "invalidContact": "prawidłowy numer telefonu",
            "tooManyTerms": "zgodna liczba terminów",
        }
        missing = data.get("missing")
        if not isinstance(missing, list):
            return api_error("Brak przyczyny nieudanej próby.", 400)
        missing = [missing_labels[key] for key in missing[:5] if isinstance(key, str) and key in missing_labels]
        if not missing:
            return api_error("Brak przyczyny nieudanej próby.", 400)

        details.insert(0, f"Brakujące lub błędne: {', '.join(missing)}")
        item = create_contact_message({
            "contact": contact,
            "preferred_term": preferred_term,
            "message": "\n".join(details),
            "origin": "failed_signup",
        })
        return jsonify({"id": item["id"]}), 201

    return safe(handler)


@app.post("/api/parent/messages")
@persistent_rate_limit(10, 60 * 60, "parent-message-hour", parent_rate_limit_key)
@persistent_rate_limit(40, 24 * 60 * 60, "parent-message-day", parent_rate_limit_key)
def api_parent_create_message():
    def handler():
        data = payload()
        session_data = parent_access_by_token(data.get("token"))

        if not session_data:
            return api_error("Link rodzica jest nieprawidłowy albo wygasł.", 401)

        student = session_data["student"]

        if not student["is_active"]:
            return api_error("Konto ucznia jest nieaktywne.", 403)

        message = str(data.get("message") or "").strip()

        if not message:
            return api_error("Wpisz treść pytania.")

        touch_parent_access(session_data["access"]["id"])
        item = create_contact_message({
            "contact": f"Rodzic ucznia: {student['display_name']}",
            "message": message,
            "origin": "parent",
            "user_id": student["id"],
        })

        return jsonify({
            "message": item,
        }), 201

    return safe(handler)


@app.get("/api/progress/me")
@rate_limit(60, 60, "progress-read")
@require_auth
def api_my_progress(user):
    return jsonify({
        "progress": rescore_true_false_progress(progress_for_user(user["id"])),
    })


@app.get("/api/review-tasks/me")
@rate_limit(60, 60, "review-task-read")
@require_auth
def api_my_review_tasks(user):
    return jsonify({
        "review_tasks": review_tasks_for_user(user["id"], include_resolved=True),
    })


@app.get("/api/course-assets/<path:asset_path>")
@rate_limit(180, 60, "course-asset-read")
@require_auth
def api_course_asset(user, asset_path):
    if not course_asset_allowed_for_user(asset_path, user):
        return api_error("Brak dostępu do tego materiału.", 403)

    if asset_path.endswith(".json") and not has_full_course_access(user):
        data = read_course_json(asset_path)
        if isinstance(data, list):
            response = jsonify([task for task in data if is_homework_task(task)])
        elif isinstance(data, dict) and isinstance(data.get("items"), list):
            items = []
            for item in data["items"]:
                source = str(item.get("sourceFile") or "").removeprefix("zadania/kurs/")
                tasks = read_course_json(source)
                if isinstance(tasks, list) and any(
                    task.get("file") == item.get("taskFile") and is_homework_task(task) for task in tasks
                ):
                    items.append(item)
            response = jsonify({**data, "items": items})
        else:
            response = jsonify({"error": "Nie znaleziono materiału kursowego na serwerze."})
            response.status_code = 404
        response.headers["Cache-Control"] = "private, no-store"
        return response

    try:
        response = send_from_directory(COURSE_ASSET_ROOT, asset_path, conditional=True)
    except NotFound:
        response = jsonify({"error": "Nie znaleziono materiału kursowego na serwerze."})
        response.status_code = 404
        response.headers["Cache-Control"] = "no-store"
        return response

    response.headers["Cache-Control"] = (
        "private, no-store"
    )

    return response


@app.post("/api/speed-training/attempts")
@rate_limit(20, 10 * 60, "training-attempt-start")
@require_auth
def api_start_speed_training_attempt(user):
    def handler():
        parameters = training_attempt_parameters(payload(), user)
        started_at = int(time.time())
        token = training_attempt_serializer().dumps({
            "user_id": user["id"],
            "started_at": started_at,
            "nonce": secrets.token_urlsafe(12),
            **parameters,
        })
        expires_at = (
            datetime.now(timezone.utc) + timedelta(minutes=10)
        ).isoformat()

        register_speed_training_attempt(token, user["id"], expires_at)

        return jsonify({
            "attempt_token": token,
            "round_seconds": parameters["round_seconds"],
        }), 201

    return safe(handler)


@app.post("/api/speed-training/results")
@rate_limit(12, 10 * 60, "training-result-write")
@rate_limit(100, 24 * 60 * 60, "training-result-write-day")
@require_auth
def api_save_speed_training_result(user):
    def handler():
        data = payload()
        attempt_token = str(data.get("attempt_token") or "")

        try:
            attempt = training_attempt_serializer().loads(attempt_token, max_age=10 * 60)
        except (BadSignature, SignatureExpired):
            return api_error("Próba odrzucona: rozpocznij nową rundę.", 400)

        parameters = training_attempt_parameters(data, user)

        if int(attempt.get("user_id") or 0) != int(user["id"]):
            return api_error("Próba odrzucona: nieprawidłowy użytkownik.", 400)

        if any(attempt.get(key) != value for key, value in parameters.items()):
            return api_error("Próba odrzucona: zmieniono parametry rundy.", 400)

        elapsed_seconds = time.time() - int(attempt.get("started_at") or 0)

        if elapsed_seconds < parameters["round_seconds"] - 3:
            return api_error("Próba odrzucona: runda zakończyła się zbyt wcześnie.", 400)

        correct_count = int(data.get("correct_count") or 0)
        mistake_count = int(data.get("mistake_count") or 0)
        best_streak = int(data.get("best_streak") or 0)
        maximum_attempts = parameters["round_seconds"] * 3

        if (
            correct_count < 0
            or mistake_count < 0
            or best_streak < 0
            or best_streak > correct_count
            or correct_count + mistake_count > maximum_attempts
        ):
            return api_error("Próba odrzucona: nieprawidłowa punktacja.", 400)

        if not consume_speed_training_attempt(attempt_token, user["id"]):
            return api_error("Próba została już zapisana albo wygasła.", 400)

        data.update(parameters)

        result = record_speed_training_result(user["id"], data)

        return jsonify({
            "result": result,
        }), 201

    return safe(handler)


@app.get("/api/speed-training/leaderboard")
@rate_limit(60, 60, "training-leaderboard-read")
@require_auth
def api_speed_training_leaderboard(user):
    filters = {
        "level": request.args.get("level"),
        "topic": request.args.get("topic"),
        "difficulty": request.args.get("difficulty"),
        "round_seconds": request.args.get("round_seconds"),
        "period": request.args.get("period"),
    }

    if user.get("role") == "student":
        filters["level"] = training_level_for_user(user)

    limit = request.args.get("limit", 10)

    return jsonify({
        "leaderboard": speed_training_leaderboard(
            filters=filters,
            limit=limit,
            viewer_user_id=user["id"],
        ),
    })


@app.get("/api/speed-training/history")
@rate_limit(60, 60, "training-history-read")
@require_auth
def api_speed_training_history(user):
    filters = {
        "level": request.args.get("level"),
        "topic": request.args.get("topic"),
        "difficulty": request.args.get("difficulty"),
        "round_seconds": request.args.get("round_seconds"),
        "period": request.args.get("period"),
    }

    if user.get("role") == "student":
        filters["level"] = training_level_for_user(user)

    limit = request.args.get("limit", 12)

    return jsonify({
        "history": speed_training_history(
            user_id=user["id"],
            filters=filters,
            limit=limit,
        ),
    })


@app.post("/api/parent/progress")
@persistent_rate_limit(30, 60, "parent-progress", parent_rate_limit_key)
def api_parent_progress():
    def handler():
        data = payload()
        session_data = parent_access_by_token(data.get("token"))

        if not session_data:
            return api_error("Link rodzica jest nieprawidłowy albo wygasł.", 401)

        student = session_data["student"]

        if not student["is_active"]:
            return api_error("Konto ucznia jest nieaktywne.", 403)

        touch_parent_access(session_data["access"]["id"])

        progress = [
            {key: item[key] for key in (
                "source_id", "file", "task_id", "result", "submitted_answer",
                "earned_points", "max_points", "hint_used", "created_at",
            ) if key in item}
            for item in rescore_true_false_progress(progress_for_user(student["id"]))
        ]
        review_tasks = [
            {key: item[key] for key in ("source_id", "file", "task_id", "title") if key in item}
            for item in review_tasks_for_user(student["id"])
        ]
        return jsonify({
            "student": {key: student.get(key) for key in (
                "display_name", "email", "level", "last_login_at",
            )},
            "progress": progress,
            "review_tasks": review_tasks,
            "course_lessons": [] if student.get("learning_mode")=="school" else parent_course_lessons(student["level"], progress),
        })

    return safe(handler)


@app.post("/api/parent/course-assets/<path:asset_path>")
@persistent_rate_limit(120, 60, "parent-course-asset", parent_rate_limit_key)
def api_parent_course_asset(asset_path):
    def handler():
        session_data = parent_access_by_token(payload().get("token"))
        if not session_data:
            return api_error("Link rodzica jest nieprawidłowy albo wygasł.", 401)

        student = session_data["student"]
        if not student["is_active"]:
            return api_error("Konto ucznia jest nieaktywne.", 403)

        parts = asset_path.split("/")
        segment = TASK_PATH_SEGMENT_BY_STUDENT_LEVEL.get(student["level"])
        if (
            len(parts) != 3 or parts[0] != segment
            or not re.fullmatch(r"lekcja_\d+", parts[1])
            or not SAFE_TASK_FILE_RE.fullmatch(parts[2])
            or not parts[2].lower().endswith((".png", ".webp", ".jpg", ".jpeg"))
            or student.get("learning_mode")=="school"
            or not homework_asset_allowed(asset_path)
        ):
            return api_error("Brak dostępu do tego materiału.", 403)

        try:
            response = send_from_directory(COURSE_ASSET_ROOT, asset_path, conditional=True)
        except NotFound:
            return api_error("Nie znaleziono materiału kursowego na serwerze.", 404)
        response.headers["Cache-Control"] = "private, no-store"
        return response

    return safe(handler)


@app.post("/api/compound-interest")
@rate_limit(10, 60, "calculator-compound-interest")
@require_calculators_enabled
@require_auth
def api_compound_interest(_user):
    def handler():
        data = payload()
        numbers = {}
        for field, maximum in (("capital", 1_000_000_000), ("annual_rate", 100), ("years", 100), ("frequency", 12)):
            if isinstance(data[field], bool):
                return api_error("Nieprawidłowe dane wejściowe.")
            numbers[field] = Decimal(str(finite_number(data[field], 0, maximum)))
        frequency = numbers["frequency"]
        if frequency not in (1, 2, 4, 12):
            return api_error("Wybierz częstotliwość kapitalizacji.")
        raw_periods = numbers["years"] * frequency
        periods = int(raw_periods.to_integral_value())
        if abs(raw_periods - periods) > Decimal("1e-10") or (numbers["years"] > 0 and periods == 0):
            return api_error("Czas musi obejmować pełną liczbę okresów kapitalizacji.")

        with localcontext() as context:
            context.prec = 80
            principal, rate = numbers["capital"], numbers["annual_rate"]
            balance = principal * (1 + rate / (100 * frequency)) ** periods
            # School compound-interest calculations round only the final amounts.
            rounded_balance = balance.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            interest = (balance - principal).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        return jsonify({
            "capital": format(principal.normalize(), "f"),
            "annual_rate": format(rate.normalize(), "f"),
            "frequency": int(frequency), "periods": periods,
            "balance": format(rounded_balance, "f"), "interest": format(interest, "f"), "plot": None,
        })

    return safe(handler)


@app.post("/api/binomial")
@rate_limit(10, 60, "calculator-binomial")
@require_calculators_enabled
@require_auth
def api_binomial(_user):
    def handler():
        data = payload()
        values = []
        for field in ("n", "k"):
            raw_value = data[field]
            if isinstance(raw_value, bool):
                return api_error("Podaj liczby całkowite od 0 do 1000.")
            value = finite_number(raw_value, 0, 1000)
            if not value.is_integer():
                return api_error("Podaj liczby całkowite od 0 do 1000.")
            values.append(int(value))
        n, k = values
        if k > n:
            return api_error("Liczba k nie może być większa od n.")

        result, steps = binomial_calculation(n, k)
        return jsonify({"n": n, "k": k, "result": result, "steps": steps, "plot": None})

    return safe(handler)


@app.post("/api/bernoulli")
@rate_limit(10, 60, "calculator-bernoulli")
@require_calculators_enabled
@require_auth
def api_bernoulli(_user):
    def handler():
        data = payload()
        raw_n = finite_number(data["n"], 0, 200)
        if not raw_n.is_integer():
            raise ValueError("Liczba prób musi być całkowita i należeć do zakresu 0-200.")
        n = int(raw_n)

        p = finite_number(data["p"], 0, 1)
        raw_k = validate_calculator_list(data["k"], maximum_length=201)
        numbers = [finite_number(value, 0, n) for value in raw_k]
        if any(not value.is_integer() for value in numbers):
            raise ValueError("Liczba sukcesów musi być całkowita.")
        k_values = sorted({int(value) for value in numbers})
        if not k_values:
            raise ValueError("Podaj co najmniej jedną liczbę sukcesów.")

        if any(value < 0 or value > n for value in k_values):
            raise ValueError("Wartości k muszą należeć do zakresu 0-n.")

        result = bernoulli(p, n, k_values)
        p_tex = format(Decimal(str(p)).normalize(), "f").replace(".", "{,}")
        terms = []
        for k in k_values:
            factors = [rf"\binom{{{n}}}{{{k}}}"]
            # Zero exponents contribute 1; omit them to avoid displaying 0^0.
            if k:
                factors.append(rf"\left({p_tex}\right)^{{{k}}}")
            if n - k:
                factors.append(rf"\left(1-{p_tex}\right)^{{{n-k}}}")
            terms.append(r"\cdot ".join(factors))
        event = f"X={k_values[0]}" if len(k_values) == 1 else r"X\in\{" + ",".join(map(str, k_values)) + r"\}"
        calculation = rf"P({event})=" + "+".join(terms) + "=" + sp.latex(result)
        rounded_result = Decimal(str(sp.N(result, 20))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        plot = bernoulli_plot(p, n, k_values) if wants_plot(data) else None

        return jsonify({
            "result": sp.latex(result),
            "rounded": str(rounded_result),
            "calculation": calculation,
            "plot": plot,
        })

    return safe(handler)


@app.post("/api/poly")
@rate_limit(10, 60, "calculator-poly")
@require_calculators_enabled
@require_auth
def api_poly(_user):
    def handler():
        data = payload()
        raw_coeffs = validate_calculator_list(data["coeffs"], maximum_length=5)

        if not raw_coeffs:
            raise ValueError("Brakuje współczynników.")

        coeffs = [finite_number(value, -100_000, 100_000) for value in raw_coeffs]
        sol, fac, expanded, plot = poly_solve(coeffs, include_plot=wants_plot(data))

        return jsonify({
            "sol": [sp.latex(s) for s in sol],
            "fac": sp.latex(fac),
            "factored": sp.latex(fac),
            "general": sp.latex(expanded),
            "plot": plot,
        })

    return safe(handler)


@app.post("/api/styczna")
@rate_limit(10, 60, "calculator-tangent")
@require_calculators_enabled
@require_auth
def api_styczna(_user):
    def handler():
        data = payload()
        xa = finite_number(data["xa"])
        ya = finite_number(data["ya"])
        xs = finite_number(data["xs"])
        ys = finite_number(data["ys"])
        radius = finite_number(data["r"], 0.000001, 1_000_000)
        result = styczna(xa, ya, xs, ys, radius)
        plot = styczna_plot(xa, ya, xs, ys, radius, result) if wants_plot(data) else None

        return jsonify({
            "result": [sp.latex(item) if isinstance(item, sp.Equality) else f"y = {sp.latex(item)}" for item in result],
            "plot": plot,
        })

    return safe(handler)


@app.post("/api/line_circle")
@rate_limit(10, 60, "calculator-line-circle")
@require_calculators_enabled
@require_auth
def api_line_circle(_user):
    def handler():
        data = payload()
        coefficient_a = finite_number(data["A"])
        coefficient_b = finite_number(data["B"])
        coefficient_c = finite_number(data["C"])
        center_p = finite_number(data["p"])
        center_q = finite_number(data["q"])
        radius = finite_number(data["r"], 0.000001, 1_000_000)

        if coefficient_a == 0 and coefficient_b == 0:
            raise ValueError("Równanie prostej jest nieprawidłowe.")

        result = line_and_circle(
            coefficient_a,
            coefficient_b,
            coefficient_c,
            center_p,
            center_q,
            radius,
        )
        plot = line_and_circle_plot(
            coefficient_a,
            coefficient_b,
            coefficient_c,
            center_p,
            center_q,
            radius,
            result,
        ) if wants_plot(data) else None

        return jsonify({
            "result": [sp.latex(item) for item in result],
            "plot": plot,
        })

    return safe(handler)


@app.post("/api/two_circles")
@rate_limit(10, 60, "calculator-two-circles")
@require_calculators_enabled
@require_auth
def api_two_circles(_user):
    def handler():
        data = payload()
        center_a = finite_number(data["a"])
        center_b = finite_number(data["b"])
        radius_c = finite_number(data["c"], 0.000001, 1_000_000)
        center_p = finite_number(data["p"])
        center_q = finite_number(data["q"])
        radius_r = finite_number(data["r"], 0.000001, 1_000_000)
        result = two_circles(center_a, center_b, radius_c, center_p, center_q, radius_r)
        plot = two_circles_plot(
            center_a,
            center_b,
            radius_c,
            center_p,
            center_q,
            radius_r,
            result,
        ) if wants_plot(data) else None

        return jsonify({
            "result": [sp.latex(item) for item in result],
            "message": "Okręgi pokrywają się - mają nieskończenie wiele punktów wspólnych."
            if (center_a, center_b, radius_c) == (center_p, center_q, radius_r) else "",
            "plot": plot,
        })

    return safe(handler)


@app.post("/api/angle")
@rate_limit(10, 60, "calculator-angle")
@require_calculators_enabled
@require_auth
def api_angle(_user):
    def handler():
        data = payload()
        slope_a = finite_number(data["a1"], -100_000, 100_000)
        slope_b = finite_number(data["a2"], -100_000, 100_000)
        result = lines_angle(slope_a, slope_b)
        plot = lines_angle_plot(slope_a, slope_b) if wants_plot(data) else None

        return jsonify({
            "result": result,
            "plot": plot,
        })

    return safe(handler)


from whiteboard import register_whiteboard_routes
register_whiteboard_routes(app, require_auth, require_admin, require_staff)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="127.0.0.1", port=port, debug=False)
