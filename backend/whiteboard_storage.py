"""Small, revisioned whiteboard documents shared through ordinary HTTP requests."""

import json
import hashlib
import math
import re
import secrets
import time
from time import time as presence_now
from calendar import Calendar
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from zoneinfo import ZoneInfo

from auth_storage import database_engine, execute, get_db, now_iso, get_user_by_id, prepare_sql
from whiteboard_codec import encode_block, decode_block
from whiteboard_image_maintenance import init_image_maintenance_db
from whiteboard_lesson_clock import snapshot as lesson_clock_snapshot


KEY = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_OBJECTS = 20000
BOARD_WIDTH = 250 * 28
MAX_BOARD_DATA_BYTES = 5_000_000
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_BOARD_IMAGE_BYTES = 20 * 1024 * 1024
CHEM_CHAINS = {'chem-chain','chem-alkene','chem-alkyne','chem-branched'}
DIAGRAMS = {"triangle", "right-triangle", "square", "diamond", "parallelogram", "trapezoid", "right-trapezoid", "angle", "axes",
            "number-line", "double-arrow", "cube", "cuboid", "prism", "pyramid", "cylinder", "cone", "sphere", "plane", "sector",
            'chem-benzene','chem-aromatic','chem-toluene','chem-ethylbenzene','chem-styrene','chem-naphthalene',
            'chem-cyclopentane','chem-cyclohexane','chem-test-tube','chem-beaker','chem-erlenmeyer','chem-round-flask',
            'chem-volumetric-flask','chem-cylinder','chem-burette','chem-pipette','chem-funnel'} | CHEM_CHAINS


class BoardError(Exception):
    def __init__(self, message, status=400, current=None):
        super().__init__(message)
        self.status = status
        self.current = current


def init_whiteboard_db(db):
    binary = "BYTEA" if database_engine() == "postgres" else "BLOB"
    for sql in [
        """CREATE TABLE IF NOT EXISTS wb_boards (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS wb_objects (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            id TEXT NOT NULL, payload TEXT, version INTEGER NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0, last_op TEXT NOT NULL, created_version INTEGER NOT NULL,
            PRIMARY KEY (board_id, id))""",
        "CREATE INDEX IF NOT EXISTS idx_wb_changes ON wb_objects(board_id, version)",
        """CREATE TABLE IF NOT EXISTS wb_image_refs (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            object_id TEXT NOT NULL, image_id TEXT NOT NULL,
            PRIMARY KEY(board_id,object_id))""",
        "CREATE INDEX IF NOT EXISTS idx_wb_image_refs ON wb_image_refs(board_id,image_id)",
        f"""CREATE TABLE IF NOT EXISTS wb_chunks (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            bucket INTEGER NOT NULL, payload {binary} NOT NULL,
            version INTEGER NOT NULL, size INTEGER NOT NULL,
            PRIMARY KEY (board_id,bucket))""",
        "CREATE INDEX IF NOT EXISTS idx_wb_chunk_changes ON wb_chunks(board_id,version)",
        f"""CREATE TABLE IF NOT EXISTS wb_images (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            id TEXT NOT NULL, mime TEXT NOT NULL, data {binary} NOT NULL,
            size INTEGER NOT NULL, PRIMARY KEY (board_id, id))""",
        f"""CREATE TABLE IF NOT EXISTS wb_image_blobs (
            id TEXT PRIMARY KEY, mime TEXT NOT NULL, data {binary} NOT NULL, size INTEGER NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS wb_presence (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            client_id TEXT NOT NULL, user_id INTEGER NOT NULL,
            last_seen DOUBLE PRECISION NOT NULL, PRIMARY KEY (board_id, client_id))""",
        """CREATE TABLE IF NOT EXISTS wb_assets (
            board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            id TEXT NOT NULL, source_path TEXT NOT NULL, PRIMARY KEY (board_id,id))""",
        """CREATE TABLE IF NOT EXISTS wb_exam_completions (
            student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            source_id TEXT NOT NULL, board_id TEXT NOT NULL REFERENCES wb_boards(id) ON DELETE CASCADE,
            completed_on TEXT NOT NULL, marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL, marked_at TEXT NOT NULL,
            PRIMARY KEY(student_id,source_id))""",
        'CREATE INDEX IF NOT EXISTS idx_wb_exam_board ON wb_exam_completions(board_id)',
        """CREATE TABLE IF NOT EXISTS wb_student_links (
            student_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,token_ciphertext TEXT NOT NULL,
            created_at TEXT NOT NULL,updated_at TEXT NOT NULL)""",
    ]:
        db.execute(sql)
    if database_engine() == "postgres":
        db.execute("ALTER TABLE wb_boards ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE")
    elif "owner_id" not in {row["name"] for row in db.execute("PRAGMA table_info(wb_boards)").fetchall()}:
        db.execute("ALTER TABLE wb_boards ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE")
    if database_engine() == 'postgres':
        db.execute('ALTER TABLE wb_boards ADD COLUMN IF NOT EXISTS lesson_started_at TEXT')
    elif 'lesson_started_at' not in {row['name'] for row in db.execute('PRAGMA table_info(wb_boards)').fetchall()}:
        db.execute('ALTER TABLE wb_boards ADD COLUMN lesson_started_at TEXT')
    for column,definition in [('homework',"TEXT NOT NULL DEFAULT ''"),('homework_version','INTEGER NOT NULL DEFAULT 0'),
        ('lesson_elapsed','DOUBLE PRECISION NOT NULL DEFAULT 0'),('lesson_checkpoint','DOUBLE PRECISION'),('lesson_active_until','DOUBLE PRECISION'),
        ('personal_owner_id','INTEGER REFERENCES users(id) ON DELETE CASCADE')]:
        if database_engine()=='postgres':
            db.execute(f'ALTER TABLE wb_boards ADD COLUMN IF NOT EXISTS {column} {definition}')
        elif column not in {row['name'] for row in db.execute('PRAGMA table_info(wb_boards)')}:
            db.execute(f'ALTER TABLE wb_boards ADD COLUMN {column} {definition}')
    db.execute("CREATE INDEX IF NOT EXISTS idx_wb_owner ON wb_boards(owner_id,updated_at)")
    db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_wb_personal_owner ON wb_boards(personal_owner_id) WHERE personal_owner_id IS NOT NULL')
    db.execute("CREATE INDEX IF NOT EXISTS idx_wb_owner_created ON wb_boards(owner_id,created_at DESC,id DESC)")
    db.execute("CREATE INDEX IF NOT EXISTS idx_wb_created ON wb_boards(created_at DESC,id DESC)")
    if database_engine() == "postgres":
        db.execute("ALTER TABLE wb_images ADD COLUMN IF NOT EXISTS blob_id TEXT REFERENCES wb_image_blobs(id)")
    elif "blob_id" not in {row["name"] for row in db.execute("PRAGMA table_info(wb_images)").fetchall()}:
        db.execute("ALTER TABLE wb_images ADD COLUMN blob_id TEXT REFERENCES wb_image_blobs(id)")
    db.execute("CREATE INDEX IF NOT EXISTS idx_wb_image_blob ON wb_images(blob_id)")
    if database_engine() == 'postgres':
        db.execute('ALTER TABLE wb_images ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0')
    elif 'is_deleted' not in {row['name'] for row in db.execute('PRAGMA table_info(wb_images)')}:
        db.execute('ALTER TABLE wb_images ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0')
    db.execute('CREATE INDEX IF NOT EXISTS idx_wb_images_active ON wb_images(board_id,is_deleted)')
    init_image_maintenance_db(db)
    if database_engine() == "postgres":
        db.execute("""CREATE OR REPLACE FUNCTION wb_cleanup_image_blob() RETURNS trigger AS $$
            BEGIN
                DELETE FROM wb_image_blobs b WHERE b.id=OLD.blob_id
                    AND NOT EXISTS(SELECT 1 FROM wb_images i WHERE i.blob_id=b.id);
                RETURN NULL;
            END; $$ LANGUAGE plpgsql""")
        db.execute("""DO $$ BEGIN
            IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='wb_cleanup_image_blob_trigger'
                AND tgrelid='wb_images'::regclass) THEN
                CREATE TRIGGER wb_cleanup_image_blob_trigger AFTER DELETE ON wb_images
                    FOR EACH ROW EXECUTE FUNCTION wb_cleanup_image_blob();
            END IF;
        END $$""")
    else:
        db.execute("""CREATE TRIGGER IF NOT EXISTS wb_cleanup_image_blob_trigger AFTER DELETE ON wb_images
            WHEN OLD.blob_id IS NOT NULL BEGIN
                DELETE FROM wb_image_blobs WHERE id=OLD.blob_id
                    AND NOT EXISTS(SELECT 1 FROM wb_images WHERE blob_id=OLD.blob_id);
            END""")
    while True:
        row=db.execute("SELECT board_id,id,mime,data,size FROM wb_images WHERE blob_id IS NULL LIMIT 1").fetchone()
        if row is None:
            break
        raw=bytes(row["data"])
        digest=hashlib.sha256(raw).hexdigest()
        db.execute(prepare_sql("INSERT INTO wb_image_blobs(id,mime,data,size) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING"),
                   (digest,row["mime"],raw,len(raw)))
        db.execute(prepare_sql("UPDATE wb_images SET data=?,blob_id=? WHERE board_id=? AND id=?"),
                   (b"",digest,row["board_id"],row["id"]))
    for column in ["storage_format", "object_count", "storage_bytes", "image_refs_ready"]:
        if database_engine() == "postgres":
            db.execute(f"ALTER TABLE wb_boards ADD COLUMN IF NOT EXISTS {column} INTEGER NOT NULL DEFAULT 0")
        elif column not in {row["name"] for row in db.execute("PRAGMA table_info(wb_boards)").fetchall()}:
            db.execute(f"ALTER TABLE wb_boards ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0")
    for board in db.execute("SELECT id FROM wb_boards WHERE storage_format=0").fetchall():
        _migrate_board(db, board["id"])
    for board in db.execute('SELECT id FROM wb_boards WHERE image_refs_ready=0').fetchall():
        key=board['id']
        # Inspect one compressed block at a time; large boards do not need to be restored in memory.
        for chunk in execute('SELECT payload FROM wb_chunks WHERE board_id=?',(key,)):
            for object_id,record in decode_block(chunk['payload']).items():
                value=record['object']
                if value and value['type']=='image':
                    execute('INSERT INTO wb_image_refs(board_id,object_id,image_id) VALUES(?,?,?) ON CONFLICT(board_id,object_id) DO UPDATE SET image_id=excluded.image_id',
                            (key,object_id,value['imageId']))
        execute('''UPDATE wb_images SET is_deleted=CASE WHEN EXISTS(
            SELECT 1 FROM wb_image_refs r WHERE r.board_id=wb_images.board_id AND r.image_id=wb_images.id) THEN 0 ELSE 1 END
            WHERE board_id=?''',(key,))
        execute('UPDATE wb_boards SET image_refs_ready=1 WHERE id=?',(key,))


def object_bucket(object_id):
    return 256 + (int.from_bytes(hashlib.sha256(object_id.encode()).digest()[:4], 'big') & 0x3fffffff)


def object_chunks(board_id, object_ids):
    candidates={key:tuple(dict.fromkeys((object_bucket(key),hashlib.sha256(key.encode()).digest()[0]))) for key in object_ids}
    addresses=sorted({bucket for choices in candidates.values() for bucket in choices})
    loaded={}
    for start in range(0,len(addresses),500):
        batch=addresses[start:start+500]
        for row in execute('SELECT bucket,payload,size FROM wb_chunks WHERE board_id=? AND bucket IN ('+','.join('?' for _ in batch)+')',
                           (board_id,*batch)):
            loaded[row['bucket']]={'payload':row['payload'],'size':row['size']}
    def chunk(bucket):
        item=loaded.setdefault(bucket,{'size':0,'records':{}})
        if 'records' not in item:item['records']=decode_block(item.pop('payload'))
        return item
    chunks={};locations={}
    for key,choices in candidates.items():
        # Existing 256-bucket boards stay readable and editable without a bulk rewrite.
        bucket=next((bucket for bucket in choices if key in chunk(bucket)['records']),choices[0])
        chunks[bucket]=chunk(bucket);locations[key]=bucket
    return chunks,locations


def _migrate_board(db, board_id):
    if not db.execute(prepare_sql("UPDATE wb_boards SET storage_format=1 WHERE id=? AND storage_format=0 RETURNING id"),
                      (board_id,)).fetchone():
        return
    rows = execute("SELECT * FROM wb_objects WHERE board_id=?", (board_id,)).fetchall()
    blocks = {}
    for row in rows:
        blocks.setdefault(object_bucket(row["id"]), {})[row["id"]] = {
            "version": row["version"], "order": row["created_version"], "last_op": row["last_op"],
            "object": None if row["deleted"] else json.loads(row["payload"])}
    total = 0
    for bucket, records in blocks.items():
        packed = encode_block(records)
        execute("INSERT INTO wb_chunks(board_id,bucket,payload,version,size) VALUES(?,?,?,?,?)",
                (board_id, bucket, packed, max(record["version"] for record in records.values()), len(packed)))
        total += len(packed)
    execute("UPDATE wb_boards SET object_count=?,storage_bytes=?,image_refs_ready=0 WHERE id=?", (len(rows), total, board_id))
    execute("DELETE FROM wb_objects WHERE board_id=?", (board_id,))


def checked_key(value):
    if not isinstance(value, str) or not KEY.fullmatch(value):
        raise BoardError("Nieprawidłowy identyfikator.")
    return value


def board_sizes(row,drawing_key='storage_bytes'):
    item=dict(row);item.pop('image_refs_ready',None)
    if 'lesson_elapsed' in item:
        item['lesson_clock']=lesson_clock_snapshot(item,presence_now())
        for key in ['lesson_elapsed','lesson_checkpoint','lesson_active_until']:item.pop(key,None)
    item['total_bytes']=item[drawing_key]+item['image_bytes']
    item['stored_total_bytes']=item['total_bytes']+item.get('retained_image_bytes',0)
    return item


def board_by_id(board_id):
    row = execute('''SELECT b.*,COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=0),0) AS image_bytes,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=1),0) AS retained_image_bytes
        FROM wb_boards b WHERE b.id=?''', (checked_key(board_id),)).fetchone()
    if row is None:
        raise BoardError("Nie znaleziono tablicy.", 404)
    return board_sizes(row)


def board_metadata(board_id):
    row=execute('SELECT id,owner_id,revision,lesson_started_at FROM wb_boards WHERE id=?',(checked_key(board_id),)).fetchone()
    if row is None:raise BoardError('Nie znaleziono tablicy.',404)
    return dict(row)


def previous_homework(board):
    row=execute('''SELECT id,title,created_at,homework FROM wb_boards
        WHERE owner_id=? AND (created_at<? OR (created_at=? AND id<?))
        ORDER BY created_at DESC,id DESC LIMIT 1''',
        (board['owner_id'],board['created_at'],board['created_at'],board['id'])).fetchone()
    return dict(row) if row else None


def authorize_board(user, board_id, *, lightweight=False):
    if lightweight:
        row=execute('''SELECT b.id,b.owner_id,b.personal_owner_id,b.revision,EXISTS (
            SELECT 1 FROM student_teachers st JOIN users u ON u.id=st.student_id
            WHERE st.student_id=b.owner_id AND st.teacher_id=? AND u.role='student') AS assigned
            FROM wb_boards b WHERE b.id=?''',(user['id'],checked_key(board_id))).fetchone()
        if row is None:raise BoardError('Nie znaleziono tablicy.',404)
        allowed=(user['role'] in {'admin','teacher'} and row['personal_owner_id']==user['id']) if row['personal_owner_id'] is not None else user['role']=='admin' or user['role']=='student' and row['owner_id']==user['id'] or user['role']=='teacher' and row['assigned']
        if not allowed:raise BoardError('Brak dostępu do tej tablicy.',403)
        return {key:row[key] for key in ['id','owner_id','revision']}
    board = board_by_id(board_id)
    if board.get('personal_owner_id') is not None:
        if user['role'] not in {'admin','teacher'} or user['id']!=board['personal_owner_id']:raise BoardError('Brak dostępu do tej tablicy.',403)
        return board
    from teaching import can_manage_student
    allowed = user["role"] == "admin" or user["role"] == "student" and board["owner_id"] == user["id"]
    if user["role"] == "teacher":
        allowed = can_manage_student(user, board["owner_id"])
    if not allowed:
        raise BoardError("Brak dostępu do tej tablicy.", 403)
    return board


def checked_owner(value):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise BoardError("Wybierz ucznia.")
    user = get_user_by_id(value)
    if not user or user["role"] != "student" or not user["is_active"]:
        raise BoardError("Nie znaleziono aktywnego ucznia.", 404)
    return value


def list_boards(owner_id=None):
    where, args = ("owner_id=?", (owner_id,)) if owner_id is not None else ("owner_id IS NULL", ())
    rows=execute(f'''SELECT b.*,COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=0),0) AS image_bytes,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=1),0) AS retained_image_bytes
        FROM wb_boards b WHERE {where} AND personal_owner_id IS NULL ORDER BY b.created_at DESC,b.id DESC LIMIT 100''',args).fetchall()
    return [board_sizes(row) for row in rows]


def calendar_boards(user, month):
    if user['role'] not in {'teacher','admin'}:raise BoardError('Brak dostępu do kalendarza nauczyciela.',403)
    if not isinstance(month,str) or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',month):
        raise BoardError('Wybierz miesiąc.')
    try:
        dates=Calendar().monthdatescalendar(int(month[:4]),int(month[5:]))
        first=dates[0][0]
        last=dates[-1][-1]+timedelta(days=1)
        zone=ZoneInfo('Europe/Warsaw')
        start=datetime.combine(first,datetime.min.time(),zone).astimezone(timezone.utc).isoformat()
        end=datetime.combine(last,datetime.min.time(),zone).astimezone(timezone.utc).isoformat()
    except (ValueError,OverflowError):
        raise BoardError('Wybierz miesiąc.')
    where="b.created_at>=? AND b.created_at<? AND u.role='student' AND u.is_active=?"
    values=[start,end,True]
    if user['role']=='teacher':
        where+=' AND EXISTS(SELECT 1 FROM student_teachers st WHERE st.student_id=b.owner_id AND st.teacher_id=?)'
        values.append(user['id'])
    rows=execute(f'''SELECT b.id,b.title,b.owner_id,b.created_at,b.storage_bytes,b.homework,b.homework_version,u.display_name AS student_name,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=0),0) AS image_bytes,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=1),0) AS retained_image_bytes
        FROM wb_boards b JOIN users u ON u.id=b.owner_id WHERE {where}
        ORDER BY b.created_at DESC,b.id DESC''',tuple(values)).fetchall()
    return [board_sizes(row) for row in rows]


def delete_board(board_id):
    db=get_db()
    try:
        result=execute('DELETE FROM wb_boards WHERE id=?',(checked_key(board_id),))
        if not result.rowcount:raise BoardError('Nie znaleziono tablicy.',404)
        # Explicit cleanup also supports SQLite connections without foreign-key enforcement.
        for table in ['wb_objects','wb_chunks','wb_image_refs','wb_images','wb_assets','wb_presence','wb_exam_completions']:
            execute(f'DELETE FROM {table} WHERE board_id=?',(board_id,))
        db.commit()
    except Exception:
        db.rollback();raise


def storage_usage(page=1,overview_only=False):
    page_size=50
    overview=dict(execute('''SELECT COUNT(*) AS board_count, COALESCE(SUM(storage_bytes),0) AS drawing_bytes,
        (SELECT COALESCE(SUM(b.size),0) FROM wb_image_blobs b WHERE EXISTS(
            SELECT 1 FROM wb_images i WHERE i.blob_id=b.id AND i.is_deleted=0)) +
        (SELECT COALESCE(SUM(LENGTH(data)),0) FROM wb_images WHERE is_deleted=0) AS image_bytes,
        (SELECT COALESCE(SUM(size),0) FROM wb_image_blobs) +
        (SELECT COALESCE(SUM(LENGTH(data)),0) FROM wb_images) AS stored_image_bytes FROM wb_boards''').fetchone())
    overview['total_bytes']=overview['drawing_bytes']+overview['image_bytes']
    overview['stored_total_bytes']=overview['drawing_bytes']+overview.pop('stored_image_bytes')
    overview['retained_image_bytes']=overview['stored_total_bytes']-overview['total_bytes']
    if overview_only:return {'overview':overview}
    page_count=max(1,math.ceil(overview['board_count']/page_size));page=min(page,page_count)
    rows=execute('''SELECT b.id,b.title,b.created_at,b.owner_id,u.display_name AS student_name,
        b.storage_bytes AS drawing_bytes,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=0),0) AS image_bytes,
        COALESCE((SELECT SUM(i.size) FROM wb_images i WHERE i.board_id=b.id AND i.is_deleted=1),0) AS retained_image_bytes
        FROM wb_boards b LEFT JOIN users u ON u.id=b.owner_id
        ORDER BY b.created_at DESC,b.id DESC LIMIT ? OFFSET ?''',(page_size,(page-1)*page_size)).fetchall()
    boards=[board_sizes(row,'drawing_bytes') for row in rows]
    return {'overview':overview,'boards':boards,'page':page,'page_count':page_count,'page_size':page_size}


def checked_title(title):
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > 500:
        raise BoardError("Podaj temat zajęć (do 500 znaków).")
    return title.strip()


def personal_board(user):
    if user['role'] not in {'admin','teacher'}:raise BoardError('Brak dostępu do tablicy roboczej.',403)
    row=execute('SELECT id FROM wb_boards WHERE personal_owner_id=?',(user['id'],)).fetchone()
    if row is None:
        stamp=now_iso()
        execute('''INSERT INTO wb_boards(id,title,created_at,updated_at,owner_id,personal_owner_id,storage_format,image_refs_ready)
            VALUES(?,?,?,?,NULL,?,1,1) ON CONFLICT DO NOTHING''',(secrets.token_hex(16),'Tablica robocza',stamp,stamp,user['id']))
        get_db().commit();row=execute('SELECT id FROM wb_boards WHERE personal_owner_id=?',(user['id'],)).fetchone()
    return board_by_id(row['id'])


def create_board(title, owner_id=None):
    title=checked_title(title)
    if owner_id is None:raise BoardError('Najpierw wybierz lub dodaj ucznia.')
    checked_owner(owner_id)
    where, args = ("owner_id=?", (owner_id,)) if owner_id is not None else ("owner_id IS NULL", ())
    if execute(f"SELECT COUNT(*) AS n FROM wb_boards WHERE {where}", args).fetchone()["n"] >= 100:
        raise BoardError("Osiągnięto limit 100 tablic w tym zbiorze.", 409)
    board_id, stamp = secrets.token_hex(16), now_iso()
    execute("INSERT INTO wb_boards (id,title,created_at,updated_at,owner_id,storage_format,image_refs_ready) VALUES (?,?,?,?,?,1,1)",
            (board_id, title, stamp, stamp, owner_id))
    get_db().commit()
    return board_by_id(board_id)


def rename_board(board_id,title):
    title=checked_title(title)
    row=execute('UPDATE wb_boards SET title=?,updated_at=? WHERE id=? RETURNING *',(title,now_iso(),board_id)).fetchone()
    if row is None:raise BoardError('Nie znaleziono tablicy.',404)
    get_db().commit()
    return board_by_id(board_id)


def save_homework(board_id,data):
    if not isinstance(data,dict):raise BoardError('Nieprawidłowe dane.')
    text,version=data.get('homework'),data.get('expected_version')
    if not isinstance(text,str) or len(text)>2000 or any(ord(char)<32 and char not in '\n\r\t' for char in text):
        raise BoardError('Wpisz pracę domową (do 2000 znaków).')
    try:text.encode('utf-8')
    except UnicodeEncodeError:raise BoardError('Nieprawidłowy tekst pracy domowej.') from None
    if type(version) is not int or not 0<=version<2_000_000_000:raise BoardError('Nieprawidłowa wersja pracy domowej.')
    text=text.replace('\r\n','\n').replace('\r','\n').strip()
    db=get_db()
    try:
        row=execute('''UPDATE wb_boards SET homework=?,homework_version=homework_version+1,updated_at=?
            WHERE id=? AND homework_version=? RETURNING id''',(text,now_iso(),checked_key(board_id),version)).fetchone()
        if row is None:
            current=board_by_id(board_id)
            raise BoardError('Praca domowa została zmieniona na innym urządzeniu. Wczytaj aktualną wersję.',409,
                             {'homework':current['homework'],'homework_version':current['homework_version']})
        db.commit()
    except Exception:
        db.rollback();raise
    return board_by_id(board_id)


def number(value, low=-100000, high=100000):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise BoardError("Nieprawidłowe współrzędne.")
    if not math.isfinite(value) or not low <= value <= high:
        raise BoardError("Wartość poza dozwolonym zakresem.")
    return round(value, 2)


def validate_graph_function(value):
    if not isinstance(value,dict):raise BoardError('Nieprawidłowa funkcja.')
    name=value.get('functionName','f')
    if not isinstance(name,str) or not re.fullmatch(r'[a-df-wyz]',name):
        raise BoardError('Nieprawidłowe oznaczenie funkcji.')
    expression=value.get('expression')
    if not isinstance(expression,str) or len(expression)>200 or not re.fullmatch(r'[0-9a-zA-Z\s+*/^().,;−–²³√∛-]+',expression):
        raise BoardError('Sprawdź wzór funkcji.')
    for match in re.finditer(r'[a-zA-Z]+(?:10)?',expression):
        token=match.group()
        if token not in {'x','e','pi','sqrt','cbrt','abs','sin','cos','tan','cot','log','log10','ln','exp'} and not re.fullmatch(r'[a-df-wyz]',token):
            raise BoardError('Sprawdź wzór funkcji.')
        if re.fullmatch(r'[a-df-wyz]',token) and not re.match(r'\s*\(',expression[match.end():]):
            raise BoardError('Sprawdź wzór funkcji.')
    result={'functionName':name,'expression':expression.strip()}
    if 'functionRefs' in value:
        refs=value['functionRefs']
        if not isinstance(refs,dict) or len(refs)>24 or any(not isinstance(key,str) or not re.fullmatch(r'[a-df-wyz]',key) for key in refs):
            raise BoardError('Nieprawidłowe powiązania funkcji.')
        result['functionRefs']={key:checked_key(target) for key,target in refs.items()}
    return result


def graph_functions(value):
    return ([value] if value and value.get('expression') else [])+(value.get('functions',[]) if value else [])


def validate_object(value, board_id):
    if not isinstance(value, dict):
        raise BoardError("Nieprawidłowy obiekt.")
    kind = value.get("type")
    if not isinstance(kind, str) or kind not in {"pen", "erase", "line", "arrow", "rect", "ellipse", "text", "image", "formula", "diagram", "calculator", "header"}:
        raise BoardError("Nieobsługiwane narzędzie.")
    result = {"type": kind, "x": number(value.get("x", 0)), "y": number(value.get("y", 0))}
    rotation = round(number(value.get('rotation', 0), -360000, 360000) % 360, 2) % 360
    if rotation:
        result['rotation'] = rotation
    if 'groupId' in value:
        if kind not in {'image','header'}:raise BoardError('Nieprawidłowe grupowanie zadania.')
        result['groupId']=checked_key(value['groupId'])
    if kind != "image":
        if not isinstance(value.get("color"), str) or not COLOR.fullmatch(value["color"]):
            raise BoardError("Nieprawidłowy kolor.")
        result["color"] = value["color"].lower()
        result["stroke"] = number(value.get("stroke", 2), 0.5, 80 if kind=="erase" else 20)
        style = value.get("lineStyle", "solid")
        if not isinstance(style, str) or style not in {"solid", "dashed", "dotted"}:
            raise BoardError("Nieprawidłowy styl linii.")
        if style != "solid":
            result["lineStyle"] = style
    if kind in {"pen", "erase", "line", "arrow"}:
        points = value.get("points")
        if not isinstance(points, list) or len(points) < 4 or len(points) > 2400 or len(points) % 2:
            raise BoardError("Zbyt długa lub nieprawidłowa linia.")
        if kind not in {"pen","erase"} and len(points) != 4:
            raise BoardError("Nieprawidłowy odcinek.")
        result["points"] = [number(point) for point in points]
        if kind=='arrow' and 'vectorName' in value:
            name=value['vectorName']
            if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z]{1,8}(?:_[0-9]{1,2})?',name):raise BoardError('Nieprawidłowa nazwa wektora.')
            result['vectorName']=name
            if 'vectorCoordinates' in value:
                coords=value['vectorCoordinates']
                if not isinstance(coords,list) or len(coords)!=2:raise BoardError('Podaj dwie współrzędne wektora.')
                normalized=[]
                for coordinate in coords:
                    if not isinstance(coordinate,str) or len(coordinate)>24:raise BoardError('Nieprawidłowe współrzędne wektora.')
                    text=re.sub(r'\s+','',coordinate).replace(',','.').replace('−','-')
                    scalar=r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)'
                    if not re.fullmatch(scalar+r'(?:/'+scalar+r')?',text):raise BoardError('Wpisz liczbę lub ułamek.')
                    try:
                        parts=text.split('/');amount=Fraction(parts[0])/(Fraction(parts[1]) if len(parts)>1 else 1)
                        if abs(amount)>1000000:raise ValueError()
                    except (ValueError,ZeroDivisionError):raise BoardError('Nieprawidłowe współrzędne wektora.')
                    normalized.append(text)
                result['vectorCoordinates']=normalized
        elif 'vectorCoordinates' in value:raise BoardError('Współrzędne dotyczą tylko nazwanego wektora.')
        if kind == "pen" and "smooth" in value:
            if not isinstance(value["smooth"], bool):
                raise BoardError("Nieprawidłowy zapis pisma.")
            result["smooth"] = value["smooth"]
            if 'penStyle' in value:
                if value['penStyle']!='soft':raise BoardError('Nieprawidłowy styl pisaka.')
                result['penStyle']='soft'
            if not isinstance(value.get("pressure", False), bool):
                raise BoardError("Nieprawidłowy nacisk pisaka.")
            if value.get("pressure"):
                pressures = value.get("pressures")
                if not isinstance(pressures, list) or len(pressures) != len(points) // 2:
                    raise BoardError("Nieprawidłowy zapis nacisku.")
                result.update(pressure=True, pressures=[number(p, 0, 1) for p in pressures])
    elif kind == "text":
        text = value.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > 2000:
            raise BoardError("Tekst musi mieć od 1 do 2000 znaków.")
        result.update(text=text, fontSize=number(value.get("fontSize", 24), 12, 96))
    else:
        result.update(width=number(value.get("width"), 1, 10000),
                      height=number(value.get("height"), 1, 10000))
        for flag,allowed in [('diagonal',kind=='rect'),('diagonal2',kind=='rect'),('showHeight',kind=='rect'),('showRadius',kind=='ellipse')]:
            if allowed and flag in value:
                if type(value[flag]) is not bool:raise BoardError('Nieprawidłowe oznaczenie figury.')
                result[flag]=value[flag]
        if kind == "image":
            image_id = checked_key(value.get("imageId"))
            if not execute("SELECT id FROM wb_images WHERE board_id=? AND id=?", (board_id, image_id)).fetchone() and not execute(
                    "SELECT id FROM wb_assets WHERE board_id=? AND id=?", (board_id,image_id)).fetchone():
                raise BoardError("Nie znaleziono zdjęcia.")
            result["imageId"] = image_id
        elif kind == "formula":
            tex = value.get("tex")
            text_mode=value.get('textMode',False)
            if type(text_mode) is not bool:raise BoardError('Nieprawidłowy tryb tekstu.')
            limit=4000 if text_mode else 1200
            if not isinstance(tex, str) or not tex.strip() or len(tex) > limit:
                raise BoardError(f'Wzór może mieć maksymalnie {limit} znaków.')
            result.update(tex=tex.strip(), fontSize=number(value.get("fontSize", 32), 12, 96))
            if text_mode:result['textMode']=True
        elif kind == "diagram":
            if not isinstance(value.get("shape"), str) or value["shape"] not in DIAGRAMS:
                raise BoardError("Nieprawidłowa figura.")
            result["shape"] = value["shape"]
            if value['shape']=='sector':
                result['sectorAngle']=number(value.get('sectorAngle',90),1,359)
                if 'sectorStart' in value:result['sectorStart']=number(value['sectorStart'],0,360)%360
                if 'showAngle' in value:
                    if type(value['showAngle']) is not bool:raise BoardError('Nieprawidłowe oznaczenie kąta.')
                    result['showAngle']=value['showAngle']
            elif any(key in value for key in ['sectorAngle','sectorStart','showAngle']):raise BoardError('Kąt rozwarcia dotyczy tylko wycinka koła.')
            if value['shape'] in CHEM_CHAINS:
                carbons=value.get('carbons',6)
                if type(carbons) is not int or not (3 if value['shape']=='chem-branched' else 2)<=carbons<=12:
                    raise BoardError('Łańcuch musi mieć od 2 do 12 atomów węgla (rozgałęziony co najmniej 3).')
                result['carbons']=carbons
            elif 'carbons' in value:raise BoardError('Długość łańcucha dotyczy tylko szablonów łańcuchowych.')
            if 'vertices' in value:
                count={'triangle':6,'right-triangle':6,'angle':6,'diamond':8,'parallelogram':8,'trapezoid':8,'right-trapezoid':8,'plane':8}.get(value['shape'])
                vertices=value['vertices']
                if not count or not isinstance(vertices,list) or len(vertices)!=count:raise BoardError('Nieprawidłowe wierzchołki figury.')
                if any(type(n) not in {int,float} or not math.isfinite(n) or not 0<=n<=1 for n in vertices):raise BoardError('Nieprawidłowe wierzchołki figury.')
                result['vertices']=[round(n,6) for n in vertices]
            quadrilaterals={'square','diamond','parallelogram','trapezoid','right-trapezoid','plane'}
            if 'perspective' in value:
                if value['shape'] not in {'cube','cuboid'} or not isinstance(value['perspective'],str) or value['perspective'] not in {'left','right'}:raise BoardError('Nieprawidłowa perspektywa bryły.')
                result['perspective']=value['perspective']
            for flag,shapes in [('showRadius',{'cylinder','cone','sphere'}),('showHeight',{'cylinder','cone','triangle','right-triangle'}|quadrilaterals),('diagonal',{'cube','cuboid'}|quadrilaterals),('diagonal2',quadrilaterals)]:
                if flag in value:
                    if type(value[flag]) is not bool or value['shape'] not in shapes:raise BoardError('Nieprawidłowe oznaczenia bryły.')
                    result[flag]=value[flag]
            if "dimensions" in value:
                if type(value["dimensions"]) is not bool or value["shape"] not in {"cylinder","cone","sphere"}:
                    raise BoardError("Nieprawidłowe oznaczenia bryły.")
                result["dimensions"]=value["dimensions"]
            if value["shape"]=="axes":
                result.pop("lineStyle",None)
                for field in ['xAxisLabel','yAxisLabel']:
                    if field in value:
                        label=value[field]
                        if not isinstance(label,str) or not 1<=len(label.strip())<=24 or any(ord(char)<32 for char in label):raise BoardError('Oznaczenie osi może mieć od 1 do 24 znaków.')
                        result[field]=label.strip()
                if 'curveColor' in value:
                    if not isinstance(value['curveColor'],str) or not COLOR.fullmatch(value['curveColor']):
                        raise BoardError('Nieprawidłowy kolor wykresu.')
                    result['curveColor']=value['curveColor'].lower()
                if 'functionRefs' in value:
                    refs=value['functionRefs']
                    if not isinstance(refs,dict) or len(refs)>24 or any(not isinstance(key,str) or not re.fullmatch(r'[a-df-wyz]',key) for key in refs):
                        raise BoardError('Nieprawidłowe powiązania funkcji.')
                    result['functionRefs']={key:checked_key(target) for key,target in refs.items()}
                if "xUnit" in value:
                    if value["xUnit"]!="pi":
                        raise BoardError("Nieprawidłowa jednostka osi.")
                    result["xUnit"]="pi"
            if value["shape"] in {"axes","number-line"}:
                result["xStep"] = number(value.get("xStep",1), .01, 100000)
                result["yStep"] = number(value.get("yStep",1), .01, 100000)
            if value["shape"] == "axes" and "expression" in value:
                result.update(validate_graph_function(value))
            if 'functions' in value:
                extra=value['functions']
                if value['shape']!='axes' or not isinstance(extra,list) or len(extra)>11 or extra and not result.get('expression'):
                    raise BoardError('Na jednym wykresie można umieścić do 12 funkcji.')
                if extra:
                    result['functions']=[{'functionRefs':{},**validate_graph_function(fn)} for fn in extra]
                    names=[fn.get('functionName','f') for fn in graph_functions(result)]
                    if len(set(names))!=len(names):raise BoardError('Funkcje na jednym wykresie muszą mieć różne oznaczenia.')
        elif kind == "calculator":
            for name in ["expression", "result"]:
                text = value.get(name, "")
                if not isinstance(text,str) or len(text)>(1000 if name=="result" else 180):
                    raise BoardError("Nieprawidłowy zapis kalkulatora.")
                result[name] = text
            result.update(width=248,height=362)
            mode=value.get("mode","arithmetic")
            if not isinstance(mode,str) or mode not in {"arithmetic","binomial","newton","bernoulli","compound","quadratic"}:
                raise BoardError("Nieprawidłowa funkcja kalkulatora.")
            params=value.get("params",{})
            if not isinstance(params,dict) or len(params)>5 or any(key not in {"n","k","p","capital","a","b","c"} or not isinstance(v,str) or len(v)>40 for key,v in params.items()):
                raise BoardError("Nieprawidłowe dane kalkulatora.")
            tex=value.get("resultTex","")
            if not isinstance(tex,str) or len(tex)>1200:
                raise BoardError("Nieprawidłowy wynik kalkulatora.")
            result.update(mode=mode,params=params,resultTex=tex)
        elif kind == "header":
            for name in ["title","topic","section","course"]:
                text=value.get(name,"")
                if not isinstance(text,str) or len(text)>200:
                    raise BoardError("Nieprawidłowy nagłówek zadania.")
                result[name]=text
            result["maxPoints"]=number(value.get("maxPoints",0),0,100)
            result["height"]=56
    if len(json.dumps(result).encode()) > 28000:
        raise BoardError("Obiekt jest zbyt duży.", 413)
    return result


def change_from_record(object_id, record):
    return {"id": object_id, "version": record["version"], "order": record["order"],
            "deleted": record["object"] is None, "object": record["object"]}


def board_records(board_id, after=0, through=200000):
    rows = execute("SELECT payload FROM wb_chunks WHERE board_id=? AND version>?", (board_id, after)).fetchall()
    changes = [change_from_record(key, record) for row in rows for key, record in decode_block(row["payload"]).items()
               if after < record["version"] <= through]
    return sorted(changes, key=lambda change: change["version"])


def changes_since(board_id, after):
    board = board_by_id(board_id)
    reset = after > board["revision"]
    cursor = 0 if reset else after
    count = execute("SELECT COUNT(*) AS n FROM wb_presence WHERE board_id=? AND last_seen>?",
                    (board_id, time.time() - 35)).fetchone()["n"]
    return {"board": board, "changes": board_records(board_id, cursor, board["revision"]),
            "reset": reset, "participants": count, "members": participants(board_id)}


def participants(board_id):
    rows = execute("""SELECT u.id,u.display_name,u.role,MAX(p.last_seen) AS seen
        FROM wb_presence p JOIN users u ON u.id=p.user_id
        WHERE p.board_id=? AND p.last_seen>? GROUP BY u.id,u.display_name,u.role
        ORDER BY u.role,u.display_name""", (board_id,time.time()-35)).fetchall()
    return [{"id":row["id"],"name":row["display_name"],"role":row["role"]} for row in rows]


def validate_scoped_functions(graphs,object_id,value):
    graphs={**graphs,object_id:value}
    legacy={fn.get('functionName','f'):key for key,v in graphs.items() for fn in graph_functions(v) if 'functionRefs' not in fn}
    names={};visited=set()
    def visit(key,name,path):
        identity=(key,name)
        if identity in path:raise BoardError('Definicje funkcji nie mogą tworzyć cyklu.')
        if len(path)>16:raise BoardError('Zbyt wiele zależności funkcji.')
        current=next((fn for fn in graph_functions(graphs.get(key)) if fn.get('functionName','f')==name),None)
        if not current or not current.get('expression'):raise BoardError('Nie znaleziono funkcji źródłowej.')
        if name in names and names[name]!=identity:raise BoardError('Powiązane funkcje mają powtarzające się nazwy.')
        names[name]=identity
        if identity in visited:return
        refs=set(re.findall(r'\b([a-df-wyz])\s*\(',current['expression']))
        bindings=current.get('functionRefs') if 'functionRefs' in current else {name:legacy.get(name) for name in refs}
        if set(bindings)!=refs:raise BoardError('Sprawdź powiązania funkcji.')
        for label,target in bindings.items():
            if not any(fn.get('functionName','f')==label for fn in graph_functions(graphs.get(target))):raise BoardError(f'Nie znaleziono funkcji {label}(x).')
            visit(target,label,path|{identity})
        visited.add(identity)
    for fn in graph_functions(value):visit(object_id,fn.get('functionName','f'),set())


def validate_function_links(board_id, object_id, value, previous):
    if not value or value.get("shape") != "axes" or not value.get("expression"):
        return
    old=(previous or {}).get("object") or {}
    name=value.get("functionName","f")
    if old.get("expression")==value["expression"] and old.get("functionName","f")==name and old.get('functionRefs')==value.get('functionRefs') and ('functionRefs' in old)==('functionRefs' in value) and old.get('functions')==value.get('functions'):
        return
    if not value.get('functions') and not old.get('functions') and 'functionRefs' in value and not value['functionRefs'] and not re.search(r'\b[a-df-wyz]\s*\(',value['expression']) and (not old.get('expression') or 'functionRefs' in old and old.get('functionName','f')==name):
        return
    graphs={change['id']:change['object'] for change in board_records(board_id) if change['object'] and change['object'].get('shape')=='axes'}
    removed={fn.get('functionName','f') for fn in graph_functions(old)}-{fn.get('functionName','f') for fn in graph_functions(value)}
    if any(fn.get('functionRefs',{}).get(label)==object_id for key,graph in graphs.items() if key!=object_id for fn in graph_functions(graph) for label in removed):
        raise BoardError('Poprzednie oznaczenie jest używane przez inny wykres.')
    if 'functionRefs' in value or value.get('functions'):
        validate_scoped_functions(graphs,object_id,value);return
    definitions={}
    for key,other in graphs.items():
        if key==object_id or 'functionRefs' in other or not other.get("expression"):
            continue
        other_name=other.get("functionName","f")
        if other_name==name and (not old.get("expression") or old.get("functionName","f")!=name):
            raise BoardError("To oznaczenie funkcji jest już używane.",409)
        definitions[other_name]=other["expression"]
    references=lambda expression:set(re.findall(r"\b([a-df-wyz])\s*\(",expression))
    old_name=old.get("functionName","f")
    if old.get("expression") and old_name!=name and old_name not in definitions:
        if any(old_name in references(expression) for expression in definitions.values()):
            raise BoardError("Poprzednie oznaczenie jest używane przez inny wykres.")
    definitions[name]=value["expression"]
    visited=set()
    def visit(current,path):
        if current in path:
            raise BoardError("Definicje funkcji nie mogą tworzyć cyklu.")
        if current in visited:
            return
        if current not in definitions:
            raise BoardError(f"Najpierw zdefiniuj funkcję {current}(x).")
        for dependency in references(definitions[current]):
            visit(dependency,path|{current})
        visited.add(current)
    visit(name,set())


def save_object(board_id, data, commit=True):
    if not isinstance(data, dict):
        raise BoardError("Nieprawidłowe dane.")
    object_id, op_id = checked_key(data.get("id")), checked_key(data.get("op_id"))
    expected = data.get("expected_version")
    if isinstance(expected, bool) or not isinstance(expected, int) or not 0 <= expected <= 200000:
        raise BoardError("Nieprawidłowa wersja obiektu.")
    board_metadata(board_id)
    value = None if data.get("object") is None else validate_object(data["object"], board_id)
    db = get_db()
    try:
        # Lock one room, not the entire site. Concurrent strokes get distinct revisions.
        room = execute("""UPDATE wb_boards SET revision=revision+1, updated_at=?
            WHERE id=? AND revision<200000 RETURNING revision,object_count,storage_bytes""", (now_iso(), board_id)).fetchone()
        if room is None:
            raise BoardError("Limit zmian tej tablicy został osiągnięty.", 409)
        chunks,locations=object_chunks(board_id,[object_id]);bucket=locations[object_id];chunk=chunks[bucket]
        records = chunk['records']
        previous = records.get(object_id)
        if previous and previous["last_op"] == op_id:
            if commit:
                db.rollback()
            else:
                execute("UPDATE wb_boards SET revision=revision-1 WHERE id=?",(board_id,))
            return change_from_record(object_id, previous)
        if (previous["version"] if previous else 0) != expected:
            raise BoardError("Ten obiekt został już zmieniony przez inną osobę.", 409,
                             change_from_record(object_id, previous) if previous else None)
        if not previous:
            if room["object_count"] >= MAX_OBJECTS:
                raise BoardError("Tablica jest pełna. Utwórz kolejną.", 409)
        validate_function_links(board_id,object_id,value,previous)
        order = previous["order"] if previous else room["revision"]
        records[object_id] = {"version": room["revision"], "order": order, "last_op": op_id, "object": value}
        try:
            packed = encode_block(records)
        except ValueError:
            raise BoardError("Ten fragment tablicy jest pełny. Utwórz kolejną tablicę.", 409) from None
        size = room["storage_bytes"] - (chunk["size"] if chunk else 0) + len(packed)
        if size > MAX_BOARD_DATA_BYTES and size > room["storage_bytes"]:
            raise BoardError("Zapis tablicy osiągnął 5 MB. Utwórz kolejną tablicę.", 409)
        execute("""INSERT INTO wb_chunks(board_id,bucket,payload,version,size) VALUES(?,?,?,?,?)
            ON CONFLICT(board_id,bucket) DO UPDATE SET payload=excluded.payload,version=excluded.version,size=excluded.size""",
                (board_id, bucket, packed, room["revision"], len(packed)))
        execute("UPDATE wb_boards SET object_count=?,storage_bytes=? WHERE id=?",
                (room["object_count"] + int(previous is None), size, board_id))
        previous_image=(previous.get('object') or {}).get('imageId') if previous else None
        next_image=value.get('imageId') if value and value['type']=='image' else None
        if previous_image!=next_image:
            execute('DELETE FROM wb_image_refs WHERE board_id=? AND object_id=?',(board_id,object_id))
            if next_image:
                execute('INSERT INTO wb_image_refs(board_id,object_id,image_id) VALUES(?,?,?)',(board_id,object_id,next_image))
                execute('UPDATE wb_images SET is_deleted=0 WHERE board_id=? AND id=?',(board_id,next_image))
            if previous_image:
                execute('''UPDATE wb_images SET is_deleted=1 WHERE board_id=? AND id=? AND NOT EXISTS(
                    SELECT 1 FROM wb_image_refs WHERE board_id=? AND image_id=?)''',(board_id,previous_image,board_id,previous_image))
        if commit:
            db.commit()
        return {"id": object_id, "version": room["revision"], "order": order, "deleted": value is None, "object": value}
    except Exception:
        db.rollback()
        raise


def object_bounds(value):
    points=value.get('points',[]);xs=points[::2];ys=points[1::2]
    left=min(xs,default=0);top=min(ys,default=0)
    right=max(xs) if xs else value.get('width',max(map(len,value.get('text','').split('\n')),default=1)*value.get('fontSize',24)*.65 or 1)
    bottom=max(ys) if ys else value.get('height',len(value.get('text','').split('\n'))*value.get('fontSize',24)*1.25)
    if value.get('vectorName') and value['type']=='arrow':
        name=value['vectorName'];coords=value.get('vectorCoordinates');x1,y1,x2,y2=points
        width=max(84,(len(name)+len(''.join(coords))+4)*11) if coords else max(32,len(name)*13+12)
        height=42 if coords else 32;length=math.hypot(x2-x1,y2-y1) or 1
        nx=-(y2-y1)/length;ny=(x2-x1)/length
        if ny>0 or ny==0 and nx<0:nx=-nx;ny=-ny
        distance=12+abs(nx)*width/2+abs(ny)*height/2
        lx=(x1+x2)/2+nx*distance-width/2;ly=(y1+y2)/2+ny*distance-height/2
        left=min(left,lx);top=min(top,ly);right=max(right,lx+width);bottom=max(bottom,ly+height)
    angle=math.radians(value.get('rotation',0));c=math.cos(angle);s=math.sin(angle)
    corners=[(value['x']+x*c-y*s,value['y']+x*s+y*c) for x,y in [(left,top),(right,top),(left,bottom),(right,bottom)]]
    return min(x for x,y in corners),min(y for x,y in corners),max(x for x,y in corners),max(y for x,y in corners)


def move_objects(board_id,data):
    return update_selection(board_id,data)


def style_objects(board_id,data):
    return update_selection(board_id,data,style_only=True)


def update_selection(board_id,data,style_only=False):
    if not isinstance(data,dict) or not isinstance(data.get('items'),list) or not 1<=len(data['items'])<=MAX_OBJECTS:
        raise BoardError('Nieprawidłowe zaznaczenie.')
    transform=False if style_only else data.get('transform',False)
    if type(transform) is not bool:raise BoardError('Nieprawidłowe zaznaczenie.')
    op_id=checked_key(data.get('op_id'));dx=0 if transform or style_only else number(data.get('dx'));dy=0 if transform or style_only else number(data.get('dy'))
    poses={};styles={}
    items=[];seen=set()
    for item in data['items']:
        if not isinstance(item,dict):raise BoardError('Nieprawidłowe zaznaczenie.')
        key=checked_key(item.get('id'));version=item.get('expected_version')
        if key in seen or type(version) is not int or not 1<=version<=200000:raise BoardError('Nieprawidłowe zaznaczenie.')
        if style_only:
            style={}
            if 'color' in item:
                color=item['color'];curve=item.get('curveColor',color)
                if not isinstance(color,str) or not COLOR.fullmatch(color):raise BoardError('Nieprawidłowy kolor.')
                if curve is not None and (not isinstance(curve,str) or not COLOR.fullmatch(curve)):raise BoardError('Nieprawidłowy kolor wykresu.')
                style.update(color=color.lower(),curveColor=curve.lower() if curve is not None else None)
            if 'stroke' in item:style['stroke']=number(item['stroke'],.5,20)
            if not style:raise BoardError('Nieprawidłowy styl.')
            styles[key]=style
        elif transform:
            poses[key]={'x':number(item.get('x')),'y':number(item.get('y')),'rotation':round(number(item.get('rotation',0),-360000,360000)%360,2)%360}
        seen.add(key);items.append((key,version,hashlib.sha256(f'{op_id}:{key}{":style" if style_only else ""}'.encode()).hexdigest()[:32]))
    db=get_db()
    try:
        room=execute('UPDATE wb_boards SET updated_at=updated_at WHERE id=? RETURNING revision,storage_bytes',(board_id,)).fetchone()
        if room is None:raise BoardError('Nie znaleziono tablicy.',404)
        chunks,locations=object_chunks(board_id,[key for key,_,_ in items]);previous=[]
        for key,version,operation in items:
            bucket=locations[key]
            record=chunks[bucket]['records'].get(key)
            if not record or not record['object']:raise BoardError('Zaznaczony element został usunięty.',409)
            previous.append((key,version,operation,record))
        if all(record['last_op']==operation for _,_,operation,record in previous):
            db.rollback();return {'changes':[change_from_record(key,record) for key,_,_,record in previous]}
        if room['revision']+len(items)>200000:raise BoardError('Limit zmian tej tablicy został osiągnięty.',409)
        changes=[]
        for index,(key,version,operation,record) in enumerate(previous,1):
            if record['version']!=version:raise BoardError('Zaznaczenie zmieniła inna osoba. Zaznacz je ponownie.',409)
            value={**record['object']}
            if style_only:
                if value['type'] not in {'pen','line','arrow','rect','ellipse','text','formula','diagram'}:
                    raise BoardError('Ten element nie obsługuje zmiany stylu.')
                style=styles[key]
                if 'stroke' in style:
                    if value['type'] in {'text','formula'}:raise BoardError('Ten element nie obsługuje zmiany grubości.')
                    value['stroke']=style['stroke']
                if 'color' in style:
                    value['color']=style['color']
                    if value['type']=='diagram' and value['shape']=='axes':
                        if style['curveColor'] is None:value.pop('curveColor',None)
                        else:value['curveColor']=style['curveColor']
            else:
                previous_top=object_bounds(value)[1]
                if transform:
                    value.update(poses[key])
                    if not value['rotation']:value.pop('rotation')
                else:value.update(x=round(value['x']+dx,2),y=round(value['y']+dy,2))
                left,top,right,_bottom=object_bounds(value)
                if left<-.01 or right>BOARD_WIDTH+.01 or top<min(0,previous_top)-.01:
                    raise BoardError('Zaznaczenie wykracza poza granice tablicy.')
            updated={**record,'object':value,'version':room['revision']+index,'last_op':operation}
            chunks[locations[key]]['records'][key]=updated
            changes.append(change_from_record(key,updated))
        packed=[];size=room['storage_bytes']
        for bucket,chunk in chunks.items():
            try:payload=encode_block(chunk['records'])
            except ValueError:raise BoardError('Zaznaczenie jest za duże. Wybierz mniejszy obszar.',409) from None
            size+=len(payload)-chunk['size']
            packed.append((board_id,bucket,payload,max(row['version'] for row in chunk['records'].values()),len(payload)))
        if size>MAX_BOARD_DATA_BYTES and size>room['storage_bytes']:raise BoardError('Zapis tablicy osiągnął 5 MB.',409)
        for entry in packed:
            execute('''INSERT INTO wb_chunks(board_id,bucket,payload,version,size) VALUES(?,?,?,?,?)
                ON CONFLICT(board_id,bucket) DO UPDATE SET payload=excluded.payload,version=excluded.version,size=excluded.size''',entry)
        execute('UPDATE wb_boards SET revision=?,storage_bytes=?,updated_at=? WHERE id=?',(room['revision']+len(items),size,now_iso(),board_id))
        db.commit();return {'changes':changes}
    except Exception:
        db.rollback();raise


def heartbeat(board_id, client_id, user_id, active=True):
    client_id=checked_key(client_id);now=presence_now();db=get_db()
    try:
        board=execute('''UPDATE wb_boards SET lesson_elapsed=lesson_elapsed WHERE id=?
            RETURNING owner_id,lesson_started_at,lesson_elapsed,lesson_checkpoint,lesson_active_until''',(checked_key(board_id),)).fetchone()
        if board is None:raise BoardError('Nie znaleziono tablicy.',404)
        board=dict(board);seconds=lesson_clock_snapshot(board,now)['seconds']
        execute('DELETE FROM wb_presence WHERE last_seen<?',(now-90,))
        if active:
            execute('''INSERT INTO wb_presence(board_id,client_id,user_id,last_seen) VALUES(?,?,?,?)
                ON CONFLICT(board_id,client_id) DO UPDATE SET user_id=excluded.user_id,last_seen=excluded.last_seen''',(board_id,client_id,user_id,now))
        else:execute('DELETE FROM wb_presence WHERE board_id=? AND client_id=? AND user_id=?',(board_id,client_id,user_id))
        seen=execute('''SELECT MAX(CASE WHEN u.id=? AND u.role='student' THEN p.last_seen END) AS student_seen,
            MAX(CASE WHEN u.role='admin' OR (u.role='teacher' AND EXISTS(
                SELECT 1 FROM student_teachers st WHERE st.student_id=? AND st.teacher_id=u.id)) THEN p.last_seen END) AS teacher_seen
            FROM wb_presence p JOIN users u ON u.id=p.user_id WHERE p.board_id=? AND p.last_seen>? AND u.is_active=?''',
            (board['owner_id'],board['owner_id'],board_id,now-35,True)).fetchone()
        until=min(seen['student_seen'],seen['teacher_seen'])+35 if seen['student_seen'] is not None and seen['teacher_seen'] is not None else None
        started=board['lesson_started_at'] or (now_iso() if user_id==board['owner_id'] and active else None)
        execute('UPDATE wb_boards SET lesson_elapsed=?,lesson_checkpoint=?,lesson_active_until=?,lesson_started_at=? WHERE id=?',(seconds,now,until,started,board_id))
        db.commit()
        return {'lesson_started_at':started,'lesson_clock':{'seconds':seconds,'remaining':round(max(0,until-now),3) if until is not None else 0,'at':now}}
    except Exception:
        db.rollback();raise


def store_image(board_id, image_id, raw, mime):
    board_by_id(board_id)
    db = get_db()
    try:
        execute("UPDATE wb_boards SET updated_at=? WHERE id=?", (now_iso(), board_id))
        existing = execute("SELECT id FROM wb_images WHERE board_id=? AND id=?", (board_id, image_id)).fetchone()
        if not existing:
            size = execute("SELECT COALESCE(SUM(size),0) AS n FROM wb_images WHERE board_id=?", (board_id,)).fetchone()["n"]
            if size + len(raw) > MAX_BOARD_IMAGE_BYTES:
                raise BoardError("Limit zdjęć tej tablicy wynosi 20 MB.", 413)
            digest=hashlib.sha256(raw).hexdigest()
            execute("INSERT INTO wb_image_blobs(id,mime,data,size) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING",
                    (digest,mime,raw,len(raw)))
            execute("INSERT INTO wb_images(board_id,id,mime,data,size,blob_id) VALUES(?,?,?,?,?,?)",
                    (board_id, image_id, mime, b"", len(raw),digest))
        db.commit()
    except Exception:
        db.rollback()
        raise
