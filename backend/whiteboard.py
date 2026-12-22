import hashlib
import io
import os
import warnings
from functools import wraps

from flask import Blueprint, Response, jsonify, request, send_file
from PIL import Image, UnidentifiedImageError

from auth_storage import execute
from teaching import can_manage_student
from whiteboard_storage import (
    BoardError, MAX_IMAGE_BYTES, authorize_board, changes_since, checked_key, checked_owner,
    create_board, personal_board, rename_board, save_homework, previous_homework, delete_board, heartbeat, list_boards, calendar_boards, save_object, store_image, participants, move_objects, style_objects, storage_usage,
)
from whiteboard_materials import course_catalog, import_lesson, asset_file, student_tasks, import_student_tasks, lesson_selection, last_lesson_task, homework_suggestion, exam_selection, import_exam
from whiteboard_calculator import calculate
from whiteboard_live import exchange,forget
from whiteboard_access import student_link, user_by_board_link
from whiteboard_image_maintenance import register_image_maintenance
from whiteboard_exams import exam_catalog, completed_exams, mark_completed_exam
from whiteboard_image_cache import ImageCache


def register_whiteboard_routes(app, require_auth, require_admin, require_staff):
    cache_mb=int(os.environ.get('WHITEBOARD_IMAGE_CACHE_MB','16'))
    if not 0<=cache_mb<=64:raise RuntimeError('WHITEBOARD_IMAGE_CACHE_MB musi mieścić się w zakresie 0-64.')
    image_cache=ImageCache(max_bytes=cache_mb*1024*1024)
    app.extensions['whiteboard_image_cache']=image_cache

    def uploaded_image(board_id,image_id):
        for _attempt in range(2):
            image=execute('SELECT mime,blob_id,size FROM wb_images WHERE board_id=? AND id=?',(board_id,image_id)).fetchone()
            if image is None:return None
            digest=image['blob_id']
            if digest:
                response=Response(mimetype=image['mime']);response.content_length=image['size'];response.set_etag(digest)
                response.make_conditional(request)
                if response.status_code!=200:
                    if response.status_code!=304:response.set_data(b'')
                    return response
                if request.method=='HEAD':return response
                def load():
                    row=execute('SELECT data FROM wb_image_blobs WHERE id=?',(digest,)).fetchone()
                    return row['data'] if row else None
                data=image_cache.get(digest,load)
                if data is None:continue  # Archival compression may have replaced this blob during the request.
                response.set_data(data)
                return response
            # Compatibility for inline legacy data; normal uploads use immutable blob IDs.
            row=execute('SELECT mime,data FROM wb_images WHERE board_id=? AND id=? AND blob_id IS NULL',(board_id,image_id)).fetchone()
            if row is None:continue
            response=Response(bytes(row['data']),mimetype=row['mime'])
            response.set_etag(hashlib.sha256(response.get_data()).hexdigest());response.make_conditional(request)
            return response
        raise BoardError('Zdjęcie jest właśnie aktualizowane. Spróbuj ponownie.',503)

    def require_board(handler):
        authenticated=require_auth(handler)
        @wraps(handler)
        def wrapped(*args,**kwargs):
            if 'X-Board-Access' in request.headers:
                return handler(user_by_board_link(request.headers.get('X-Board-Access')),*args,**kwargs)
            return authenticated(*args,**kwargs)
        return wrapped

    def install(prefix, name, guard):
        board = Blueprint(name, __name__, url_prefix=prefix)

        @board.errorhandler(BoardError)
        def board_error(error):
            return jsonify(error=str(error), current=error.current), error.status

        def owner(user, data):
            if user["role"] == "student":
                if data.get("owner_id") not in (None,user["id"]):
                    raise BoardError("Nie można zmienić właściciela tablicy.",403)
                return user["id"]
            raw = data.get("owner_id")
            if isinstance(raw,str) and raw.isascii() and raw.isdigit() and len(raw)<12:
                raw = int(raw)
            if user["role"] == "teacher" and not can_manage_student(user, raw):
                raise BoardError("Wybierz przypisanego ucznia.",403)
            return checked_owner(raw)

        @board.get("")
        @guard
        def rooms(user):
            return jsonify(boards=list_boards(owner(user,request.args)))

        @board.get('/calendar')
        @require_staff
        def calendar(user):
            return jsonify(boards=calendar_boards(user,request.args.get('month')))

        @board.post("")
        @guard
        def new_room(user):
            if user.get('board_link_access'):raise BoardError('Tablice tworzy nauczyciel po wybraniu ucznia.',403)
            data = request.get_json(silent=True)
            if not isinstance(data,dict):
                raise BoardError("Nieprawidłowe dane.")
            return jsonify(board=create_board(data.get("title"), owner(user,data))), 201

        @board.post('/personal')
        @require_staff
        def private_workspace(user):
            return jsonify(board=personal_board(user))

        @board.get('/access')
        @guard
        def access_info(user):
            return jsonify(authenticated=True,user={'id':user['id'],'role':user['role'],'display_name':user['display_name']})

        @board.get('/exam-catalog')
        @require_staff
        def exam_list(_user):
            return jsonify(exams=exam_catalog())

        @board.get('/exam-completions')
        @guard
        def student_exams(user):
            return jsonify(exams=completed_exams(owner(user,request.args)))

        @board.get('/<board_id>/exams')
        @guard
        def board_exams(user,board_id):
            room=authorize_board(user,board_id)
            return jsonify(exams=completed_exams(room['owner_id'],board_id))

        @board.route('/<board_id>/exams',methods=['POST','DELETE'])
        @require_staff
        def save_exam(user,board_id):
            authorize_board(user,board_id)
            return jsonify(exams=mark_completed_exam(board_id,user['id'],request.get_json(silent=True),request.method=='DELETE'))

        @board.post('/students/<int:student_id>/access-link')
        @require_staff
        def access_link(user,student_id):
            checked_owner(student_id)
            if not can_manage_student(user,student_id):raise BoardError('Brak dostępu do ucznia.',403)
            data=request.get_json(silent=True)
            if data is None:data={}
            if not isinstance(data,dict) or type(data.get('rotate',False)) is not bool:raise BoardError('Nieprawidłowe dane.')
            return jsonify(token=student_link(student_id,data.get('rotate',False)))

        @board.get("/students")
        @require_staff
        def students(_user):
            rows = execute('''SELECT id,display_name,level FROM users WHERE role='student' AND is_active=?
                AND (CAST(? AS INTEGER) IS NULL OR EXISTS (SELECT 1 FROM student_teachers st WHERE st.student_id=users.id AND st.teacher_id=?))
                ORDER BY display_name''',(True,_user["id"] if _user["role"]=="teacher" else None,_user["id"])).fetchall()
            return jsonify(students=[dict(row) for row in rows])

        @board.get('/storage')
        @require_admin
        def storage(_user):
            raw=request.args.get('page','1')
            if not raw.isascii() or not raw.isdigit() or len(raw)>6 or int(raw)<1:
                raise BoardError('Nieprawidłowa strona.')
            summary=request.args.get('summary','0')
            if summary not in {'0','1'}:raise BoardError('Nieprawidłowy zakres raportu.')
            return jsonify(storage_usage(int(raw),overview_only=summary=='1'))

        @board.get("/lessons")
        @require_staff
        def lessons(_user):
            return jsonify(lessons=course_catalog())

        @board.get('/lessons/tasks')
        @require_staff
        def lesson_range(_user):
            raw=request.args.get('lesson','')
            if not raw.isascii() or not raw.isdigit() or len(raw)>3:raise BoardError('Wybierz lekcję.')
            return jsonify(tasks=lesson_selection(request.args.get('course'),int(raw),request.args.get('section')))

        @board.get('/exam-tasks')
        @require_staff
        def exam_range(_user):
            return jsonify(tasks=exam_selection(request.args.get('source_id')))

        @board.get("/<board_id>")
        @guard
        def room(user, board_id):
            authorize_board(user,board_id,lightweight=True)
            after = request.args.get("after", "0")
            if not after.isascii() or not after.isdigit() or len(after) > 6 or int(after) > 200000:
                raise BoardError("Nieprawidłowa wersja tablicy.")
            return jsonify(changes_since(board_id, int(after)))

        @board.get("/<board_id>/info")
        @guard
        def room_info(user,board_id):
            room=authorize_board(user,board_id)
            return jsonify(board=room,previous_homework=previous_homework(room))

        @board.delete('/<board_id>')
        @require_staff
        def delete_room(user,board_id):
            authorize_board(user,board_id)
            delete_board(board_id);forget(board_id)
            return jsonify(deleted=True)

        @board.patch('/<board_id>/info')
        @require_staff
        def change_title(user,board_id):
            authorize_board(user,board_id)
            data=request.get_json(silent=True)
            if not isinstance(data,dict):raise BoardError('Nieprawidłowe dane.')
            return jsonify(board=rename_board(board_id,data.get('title')))

        @board.patch('/<board_id>/homework')
        @require_staff
        def change_homework(user,board_id):
            authorize_board(user,board_id)
            return jsonify(board=save_homework(board_id,request.get_json(silent=True)))

        @board.post("/<board_id>/objects")
        @guard
        def object_change(user, board_id):
            authorize_board(user,board_id,lightweight=True)
            return jsonify(change=save_object(board_id, request.get_json(silent=True)))

        @board.post('/<board_id>/move')
        @guard
        def move_selection(user,board_id):
            authorize_board(user,board_id,lightweight=True)
            request.max_content_length=2*1024*1024
            return jsonify(move_objects(board_id,request.get_json(silent=True)))

        @board.post('/<board_id>/style')
        @guard
        def style_selection(user,board_id):
            authorize_board(user,board_id,lightweight=True)
            request.max_content_length=2*1024*1024
            return jsonify(style_objects(board_id,request.get_json(silent=True)))

        @board.post("/<board_id>/calculate")
        @guard
        def calculator(user,board_id):
            authorize_board(user,board_id,lightweight=True)
            return jsonify(calculate(request.get_json(silent=True)))

        @board.post("/<board_id>/presence")
        @guard
        def presence(user, board_id):
            authorize_board(user,board_id,lightweight=True)
            data = request.get_json(silent=True)
            if not isinstance(data,dict) or type(data.get('active',True)) is not bool:raise BoardError('Nieprawidłowa obecność.')
            clock=heartbeat(board_id,data.get('client_id'),user['id'],data.get('active',True))
            return jsonify(ok=True,members=participants(board_id),**clock)

        @board.post("/<board_id>/live")
        @guard
        def live(user, board_id):
            room = authorize_board(user,board_id,lightweight=True)
            data=request.get_json(silent=True)
            frames=exchange(board_id,user,data)
            return jsonify(frames=frames,revision=room["revision"],**({'protocol':2} if type(data.get('protocol')) is int and data['protocol']==2 else {}))

        @board.post("/<board_id>/lessons")
        @require_staff
        def material(user, board_id):
            authorize_board(user,board_id)
            return jsonify(import_lesson(board_id,request.get_json(silent=True)))

        @board.get('/<board_id>/last-lesson-task')
        @require_staff
        def previous_course_task(user,board_id):
            room=authorize_board(user,board_id)
            return jsonify(task=last_lesson_task(room,request.args.get('course')))

        @board.get('/<board_id>/homework-suggestion')
        @require_staff
        def proposed_homework(user,board_id):
            room=authorize_board(user,board_id)
            return jsonify(suggestion=homework_suggestion(room))

        @board.post('/<board_id>/exam-tasks')
        @require_staff
        def exam_material(user,board_id):
            authorize_board(user,board_id)
            return jsonify(import_exam(board_id,request.get_json(silent=True)))

        @board.get("/<board_id>/student-tasks")
        @require_staff
        def pupil_tasks(user,board_id):
            authorize_board(user,board_id)
            tasks=student_tasks(board_id,request.args.get("kind","review"))
            return jsonify(tasks=[{"id":entry["id"],"title":entry["task"].get("title",""),"images":entry["images"]} for entry in tasks])

        @board.post("/<board_id>/student-tasks")
        @require_staff
        def pupil_task_import(user,board_id):
            authorize_board(user,board_id)
            return jsonify(import_student_tasks(board_id,request.get_json(silent=True)))

        @board.post("/<board_id>/images")
        @guard
        def upload(user, board_id):
            authorize_board(user,board_id)
            request.max_content_length = MAX_IMAGE_BYTES
            raw = request.get_data()
            if not raw:
                raise BoardError("Wybierz zdjęcie.")
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("error", Image.DecompressionBombWarning)
                    with Image.open(io.BytesIO(raw)) as image:
                        if image.format not in {"PNG", "JPEG", "WEBP"} or getattr(image, "is_animated", False):
                            raise BoardError("Dozwolone są nieanimowane PNG, JPG i WebP.")
                        width, height = image.size
                        if width * height > 16_000_000 or max(width, height) > 8192:
                            raise BoardError("Zdjęcie jest za duże (maks. 16 megapikseli).", 413)
                        mime = Image.MIME[image.format]
                        image.verify()
            except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombWarning,
                    Image.DecompressionBombError):
                raise BoardError("Nieprawidłowy plik zdjęcia.") from None
            digest=hashlib.sha256(raw).hexdigest();image_id=digest[:32]
            store_image(board_id, image_id, raw, mime)
            image_cache.put(digest,raw)
            return jsonify(image_id=image_id, width=width, height=height), 201

        @board.get("/<board_id>/images/<image_id>")
        @guard
        def download(user, board_id, image_id):
            authorize_board(user,board_id,lightweight=True)
            image_id = checked_key(image_id)
            response=uploaded_image(board_id,image_id)
            if response is None:
                asset = execute("SELECT source_path FROM wb_assets WHERE board_id=? AND id=?",(board_id,image_id)).fetchone()
                if not asset:
                    raise BoardError("Nie znaleziono zdjęcia.", 404)
                response = send_file(asset_file(asset["source_path"]))
            response.headers["Content-Security-Policy"] = "default-src 'none'"
            response.headers["Cache-Control"] = "private, no-cache"
            response.vary.update(['Authorization','X-Board-Access','Cookie'])
            return response

        app.register_blueprint(board)

    install("/api/boards","whiteboard",require_board)
    install("/api/admin/boards","whiteboard_admin",require_staff)
    register_image_maintenance(app)
