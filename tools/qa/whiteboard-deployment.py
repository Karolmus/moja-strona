"""Production-style server checks with a disposable database, never Render data."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]


def main():
    with tempfile.TemporaryDirectory(prefix="ds-whiteboard-deployment-") as directory:
        env = os.environ.copy()
        env.pop("DATABASE_URL", None)
        env.update(DATABASE_PATH=str(Path(directory) / "preview.sqlite3"),
                   SECRET_KEY="isolated-deployment-qa-not-production", RENDER="true",
                   ADMIN_EMAIL="deploy-admin@example.test", ADMIN_PASSWORD="local-preview-password",
                   RATE_LIMIT_ENABLED="true", SESSION_COOKIE_SECURE="true")
        subprocess.run([sys.executable, "backend/init_db.py"], cwd=ROOT, env=env,
                       check=True, capture_output=True, text=True)
        setup = """
import json
from app import app
from auth_storage import create_user, get_user_by_email
with app.app_context():
    teacher=create_user('deploy-teacher@example.test','Test teacher','local-preview-password',role='teacher',level=None)
    student=create_user('deploy-student@example.test','Test pupil','local-preview-password',teacher_id=teacher['id'])
    other=create_user('deploy-other@example.test','Other pupil','local-preview-password')
    print(json.dumps({'teacher':teacher['id'],'student':student['id'],'other':other['id']}))
"""
        created = subprocess.run([sys.executable, "-c", setup], cwd=ROOT / "backend", env=env,
                                 check=True, capture_output=True, text=True)
        users = json.loads(created.stdout.splitlines()[-1])
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        server = None
        log = (Path(directory) / "server.log").open("ab")

        def call(path, method="GET", data=None, token=None, raw=None, extra=None, expected=200):
            headers = dict(extra or {})
            if token:
                headers["Authorization"] = "Bearer " + token
            if data is not None:
                headers["Content-Type"] = "application/json"
                raw_body = json.dumps(data).encode()
            else:
                raw_body = raw
            request = Request(base + path, method=method, data=raw_body, headers=headers)
            try:
                response = urlopen(request, timeout=15)
            except HTTPError as error:
                response = error
            with response:
                body = response.read()
                assert response.status == expected, (path, response.status, body[:300])
                content = json.loads(body) if "application/json" in response.headers.get("Content-Type", "") else body
                return content, response.headers

        def start():
            nonlocal server
            server = subprocess.Popen([sys.executable, "-m", "gunicorn", "--chdir", "backend", "--workers", "1",
                                       "--threads", "4", "--timeout", "30", "--max-requests", "1000",
                                       "--max-requests-jitter", "100", "--bind", f"127.0.0.1:{port}", "app:app"],
                                      cwd=ROOT, env=env, stdout=log, stderr=log, start_new_session=True)
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError((Path(directory) / "server.log").read_text())
                try:
                    call("/api/health")
                    return
                except (URLError, OSError):
                    time.sleep(.1)
            raise RuntimeError("Temporary server did not start.")

        def stop():
            nonlocal server
            if server is not None:
                if server.poll() is None:
                    os.killpg(server.pid, signal.SIGTERM)
                    try:
                        server.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        os.killpg(server.pid, signal.SIGKILL)
                        server.wait(timeout=5)
                server = None

        try:
            start()
            tokens = {}
            for role in ["admin", "teacher", "student", "other"]:
                result, _ = call("/api/auth/login", "POST", {"email": f"deploy-{role}@example.test", "password": "local-preview-password"})
                tokens[role] = result["token"]
            room, _ = call("/api/boards", "POST", {"title": "Deployment QA", "owner_id": users["student"]}, tokens["teacher"], expected=201)
            route = "/api/boards/" + room["board"]["id"]
            call(route, expected=401)
            call(route, token=tokens["other"], expected=403)
            call(route + "/lessons", "POST", {"course": "mp", "lesson": 1}, tokens["student"], expected=403)
            _, cors = call(route, "OPTIONS", extra={"Origin": "https://deltasigma.pl"})
            assert cors.get("Access-Control-Allow-Origin") == "https://deltasigma.pl"
            _, rejected_cors = call(route, "OPTIONS", extra={"Origin": "https://untrusted.example"})
            assert "Access-Control-Allow-Origin" not in rejected_cors
            times = []

            def write(role):
                local = []
                for index in range(60):
                    value = {"type": "pen", "smooth": True, "x": index * 5, "y": 100,
                             "color": "#202631", "stroke": 2, "points": [0, 0, 10, 15, 20, 5]}
                    payload = {"id": uuid4().hex, "op_id": uuid4().hex, "expected_version": 0, "object": value}
                    started = time.perf_counter()
                    result, _ = call(route + "/objects", "POST", payload, tokens[role])
                    local.append((time.perf_counter() - started) * 1000)
                    assert result["change"]["object"] == value
                return local

            with ThreadPoolExecutor(max_workers=3) as pool:
                for values in pool.map(write, ["admin", "teacher", "student"]):
                    times.extend(values)
            scene, response_headers = call(route, token=tokens["student"])
            assert scene["board"]["revision"] == 180 and len(scene["changes"]) == 180
            assert "no-store" in response_headers["Cache-Control"]
            assert response_headers["X-Content-Type-Options"] == "nosniff"
            for role in ["admin", "teacher", "student"]:
                for index in range(30):
                    live, _ = call(route + "/live", "POST", {"client_id": "deployment-" + role, "sequence": index,
                                   "pointer": {"x": index, "y": 100, "tool": "pen", "color": "#202631", "drawing": True}}, tokens[role])
            assert len(live["frames"]) == 2
            image_bytes = (ROOT / "zadania/kurs/mp/lekcja_8/3.png").read_bytes()
            image, _ = call(route + "/images", "POST", token=tokens["teacher"], raw=image_bytes,
                            extra={"Content-Type": "image/png"}, expected=201)
            image_path = route + "/images/" + image["image_id"]
            assert call(image_path, token=tokens["student"])[0] == image_bytes
            stop()
            start()
            persisted, _ = call(route, token=tokens["student"])
            assert persisted["changes"] == scene["changes"]
            assert call(image_path, token=tokens["student"])[0] == image_bytes
            times.sort()
            print(json.dumps({"isolatedDatabase": True, "databaseEngine": "sqlite", "productionWorkerSettings": True,
                              "rateLimitsEnabled": True, "concurrentWriters": 3, "savedStrokes": 180,
                              "writeP50Ms": round(times[len(times)//2]), "writeP95Ms": round(times[int(len(times)*.95)]),
                              "liveParticipants": 3, "roleIsolation": True, "cors": True, "securityHeaders": True,
                              "serverRestartPreservedDataAndImages": True, "postgresTested": False}))
        finally:
            stop()
            log.close()


if __name__ == "__main__":
    main()
