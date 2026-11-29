"""Isolated local preview. Never connects to the production database."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PORT = 8799
LOG = Path(tempfile.gettempdir()) / "ds-whiteboard-preview.log"

if "--serve" not in sys.argv:
    with LOG.open("ab") as log:
        child = subprocess.Popen([sys.executable, __file__, "--serve"], stdout=log,
                                 stderr=subprocess.STDOUT, start_new_session=True)
    print(f"Preview process: {child.pid}; http://127.0.0.1:{PORT}/__preview")
    sys.exit(0)

os.environ.pop("DATABASE_URL", None)
os.environ.pop("RENDER", None)
os.environ.pop("ADMIN_EMAIL", None)
os.environ.pop("ADMIN_PASSWORD", None)
configured_db=os.environ.get("WHITEBOARD_PREVIEW_DB")
if configured_db:
    preview_db=Path(configured_db).resolve()
    relative=preview_db.relative_to(Path(tempfile.gettempdir()).resolve())
    if len(relative.parts)!=2 or not relative.parts[0].startswith("ds-whiteboard-") or relative.parts[1]!="preview.sqlite3":
        raise RuntimeError("The preview may only reuse its own temporary database.")
else:
    preview_db=Path(tempfile.mkdtemp(prefix="ds-whiteboard-")) / "preview.sqlite3"
os.environ["DATABASE_PATH"] = str(preview_db)
os.environ["SECRET_KEY"] = "local-whiteboard-preview-not-production"
os.environ["RATE_LIMIT_ENABLED"] = "false"
sys.path.insert(0, str(ROOT / "backend"))

from app import app
from auth_storage import create_user, get_user_by_email
from flask import Response, send_from_directory
from werkzeug.serving import make_server

app.static_folder = str(ROOT / "static")


@app.after_request
def configure_local_api(response):
    if response.mimetype == "text/html":
        response.direct_passthrough = False
        response.set_data(response.get_data().replace(
            b"<head>", b'<head><script src="/__preview-config.js"></script>', 1))
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/__preview-config.js")
def config():
    return Response("window.DS_API_BASE_URL=window.location.origin;", mimetype="application/javascript")


@app.get("/__preview")
@app.get("/__preview/<mode>")
def entry(mode="admin"):
    emails={"admin":"board-preview@example.test","teacher":"board-teacher@example.test","student-mp":"board-student-mp@example.test","student-eo":"board-student-eo@example.test"}
    if mode not in emails:
        return "Not found",404
    return '''<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Podgląd tablicy</title></head>
    <body><p>Wczytywanie...</p><script>
    fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:EMAIL,password:'local-preview-password'})})
    .then(r=>r.json()).then(data=>{
        localStorage.setItem('deltaSigmaAuthToken',data.token);
        localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+data.user.email,'yes');
        location.replace('/tablica.html');
    });</script></body></html>'''.replace('EMAIL',repr(emails[mode]))


@app.get("/<path:asset>")
def frontend(asset):
    return send_from_directory(ROOT, asset)


with app.app_context():
    if not get_user_by_email("board-preview@example.test"):
        create_user("board-preview@example.test", "Karol Musioł", "local-preview-password", role="admin")
    else:
        from auth_storage import execute,get_db
        execute("UPDATE users SET display_name=? WHERE email=? AND role='admin'",('Karol Musioł','board-preview@example.test'))
        get_db().commit()
    if not get_user_by_email("board-teacher@example.test"):
        create_user("board-teacher@example.test", "Nauczyciel próbny", "local-preview-password", role="teacher", level=None)
    for code,name,level in [("mp","Uczeń próbny MP","matura_podstawowa"),("eo","Uczeń próbny EO","egzamin_osmoklasisty")]:
        email=f"board-student-{code}@example.test"
        if not get_user_by_email(email):
            create_user(email,name,"local-preview-password",level=level)
    from teaching import assign_student
    pupil=get_user_by_email("board-student-mp@example.test")
    if pupil.get("teacher_id") is None:
        assign_student(pupil["id"],get_user_by_email("board-teacher@example.test")["id"])

print(f"Whiteboard preview ready: http://127.0.0.1:{PORT}/__preview", flush=True)
make_server("127.0.0.1", PORT, app, threaded=True).serve_forever()
