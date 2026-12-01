"""Teacher accounts and shared student assignments."""

import re

from auth_storage import execute, get_db, get_user_by_id, public_user, database_engine


def migrate_roles(db):
    if database_engine() == "postgres":
        row = db.execute("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='users'::regclass AND conname='users_role_check'").fetchone()
        if row and "teacher" not in row["definition"]:
            db.execute("ALTER TABLE users DROP CONSTRAINT users_role_check")
            db.execute("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','student','teacher'))")
        db.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL")
    else:
        row = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").fetchone()
        if row and "'teacher'" not in row["sql"]:
            # Rebuild only the role constraint, retaining columns, IDs, indexes and dependent rows.
            original = row["sql"]
            upgraded = original.replace("CHECK(role IN ('admin', 'student'))", "CHECK(role IN ('admin', 'student', 'teacher'))")
            if upgraded == original:
                raise RuntimeError("Nieznany schemat ról użytkowników.")
            upgraded = re.sub(r'(?i)^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?users["`]?', 'CREATE TABLE users_role_upgrade', upgraded, count=1)
            indexes = db.execute("SELECT sql FROM sqlite_master WHERE tbl_name='users' AND type IN ('index','trigger') AND sql IS NOT NULL").fetchall()
            sequence = db.execute("SELECT seq FROM sqlite_sequence WHERE name='users'").fetchone()
            columns = ','.join('"' + column["name"] + '"' for column in db.execute("PRAGMA table_info(users)"))
            db.commit()
            foreign_keys = db.execute("PRAGMA foreign_keys").fetchone()[0]
            db.execute("PRAGMA foreign_keys=OFF")
            try:
                db.execute("BEGIN IMMEDIATE")
                db.execute(upgraded)
                db.execute(f"INSERT INTO users_role_upgrade({columns}) SELECT {columns} FROM users")
                db.execute("DROP TABLE users")
                db.execute("ALTER TABLE users_role_upgrade RENAME TO users")
                for index in indexes:
                    db.execute(index["sql"])
                if sequence:
                    db.execute("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='users'", (sequence["seq"],))
                if db.execute("PRAGMA foreign_key_check").fetchone():
                    raise RuntimeError("Niezgodne powiązania kont po migracji.")
                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                db.execute(f"PRAGMA foreign_keys={foreign_keys}")
        if "teacher_id" not in {row["name"] for row in db.execute("PRAGMA table_info(users)")}:
            db.execute("ALTER TABLE users ADD COLUMN teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL")
    db.execute("CREATE INDEX IF NOT EXISTS idx_users_teacher ON users(teacher_id,role)")
    db.execute('''CREATE TABLE IF NOT EXISTS student_teachers (
        student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(student_id,teacher_id))''')
    db.execute('CREATE INDEX IF NOT EXISTS idx_student_teachers_teacher ON student_teachers(teacher_id,student_id)')
    db.execute('''INSERT INTO student_teachers(student_id,teacher_id)
        SELECT s.id,s.teacher_id FROM users s JOIN users t ON t.id=s.teacher_id
        WHERE s.role='student' AND t.role IN ('teacher','admin')
        ON CONFLICT(student_id,teacher_id) DO NOTHING''')


def can_manage_student(user, student_id):
    if user['role']=='admin':
        return bool(execute("SELECT 1 FROM users WHERE id=? AND role='student'",(student_id,)).fetchone())
    if user['role']=='teacher':
        return bool(execute('''SELECT 1 FROM student_teachers st JOIN users u ON u.id=st.student_id
            WHERE st.student_id=? AND st.teacher_id=? AND u.role='student' ''',(student_id,user['id'])).fetchone())
    return False


def student_teacher_ids(student_id):
    return [row['teacher_id'] for row in execute('SELECT teacher_id FROM student_teachers WHERE student_id=? ORDER BY teacher_id',(student_id,))]


def checked_teacher_ids(teacher_ids, current=()):
    if not isinstance(teacher_ids,list) or len(teacher_ids)>100 or any(type(key) is not int for key in teacher_ids):
        raise ValueError('Wybierz nauczycieli.')
    teacher_ids=list(dict.fromkeys(teacher_ids))
    for key in teacher_ids:
        teacher=get_user_by_id(key)
        if not teacher or teacher['role'] not in {'teacher','admin'} or not teacher['is_active'] and key not in current:
            raise ValueError('Nie znaleziono aktywnego nauczyciela.')
    return teacher_ids


def assign_student_teachers(student_id, teacher_ids):
    db=get_db()
    try:
        student=execute("UPDATE users SET teacher_id=teacher_id WHERE id=? AND role='student' RETURNING id,teacher_id",(student_id,)).fetchone()
        if not student:raise ValueError('Nie znaleziono ucznia.')
        current=set(student_teacher_ids(student_id))
        teacher_ids=checked_teacher_ids(teacher_ids,current)
        execute('DELETE FROM student_teachers WHERE student_id=?',(student_id,))
        for key in teacher_ids:
            execute('INSERT INTO student_teachers(student_id,teacher_id) VALUES(?,?)',(student_id,key))
        # Retain the primary assignment for older clients; authorization uses the full relation.
        primary=student['teacher_id'] if student['teacher_id'] in teacher_ids else teacher_ids[0] if teacher_ids else None
        execute("UPDATE users SET teacher_id=? WHERE id=?",(primary,student_id))
        db.commit()
        return get_user_by_id(student_id)
    except Exception:
        db.rollback();raise


def assign_student(student_id, teacher_id):
    return assign_student_teachers(student_id,[] if teacher_id is None else [teacher_id])


def unassigned_students():
    return [dict(row) for row in execute('''SELECT id,display_name,level FROM users u
        WHERE role='student' AND is_active=? AND teacher_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM student_teachers st WHERE st.student_id=u.id)
        ORDER BY display_name,id''',(True,)).fetchall()]


def add_student_teacher(student_id, teacher_id, only_unassigned=False):
    checked_teacher_ids([teacher_id])
    db=get_db()
    try:
        conditions=" AND teacher_id IS NULL AND is_active=? AND NOT EXISTS(SELECT 1 FROM student_teachers st WHERE st.student_id=users.id)" if only_unassigned else ''
        values=(student_id,True) if only_unassigned else (student_id,)
        # Lock the student before reading assignments; the legacy primary also prevents two simultaneous claims.
        student=execute("UPDATE users SET teacher_id=teacher_id WHERE id=? AND role='student'"+conditions+' RETURNING id',values).fetchone()
        if not student:
            db.rollback();return None
        execute('INSERT INTO student_teachers(student_id,teacher_id) VALUES(?,?) ON CONFLICT(student_id,teacher_id) DO NOTHING',(student_id,teacher_id))
        execute('UPDATE users SET teacher_id=COALESCE(teacher_id,?) WHERE id=?',(teacher_id,student_id))
        db.commit();return get_user_by_id(student_id)
    except Exception:
        db.rollback();raise


def add_teacher_students(teacher_id, student_ids):
    if not isinstance(student_ids, list) or not 1 <= len(student_ids) <= 500 or any(type(key) is not int for key in student_ids):
        raise ValueError('Wybierz uczniów.')
    checked_teacher_ids([teacher_id])
    student_ids = sorted(set(student_ids))
    db = get_db()
    try:
        # Lock in ID order and commit the whole selection together, without replacing other teachers.
        for student_id in student_ids:
            student = execute("UPDATE users SET teacher_id=COALESCE(teacher_id,?) WHERE id=? AND role='student' RETURNING id",
                              (teacher_id, student_id)).fetchone()
            if not student:
                raise ValueError('Nie znaleziono ucznia.')
            execute('INSERT INTO student_teachers(student_id,teacher_id) VALUES(?,?) ON CONFLICT(student_id,teacher_id) DO NOTHING',
                    (student_id, teacher_id))
        db.commit()
        return [get_user_by_id(key) for key in student_ids]
    except Exception:
        db.rollback()
        raise


def remove_student_teacher(student_id, teacher_id):
    db = get_db()
    try:
        student = execute("UPDATE users SET teacher_id=teacher_id WHERE id=? AND role='student' RETURNING id",
                          (student_id,)).fetchone()
        if not student:
            raise ValueError('Nie znaleziono ucznia.')
        execute('DELETE FROM student_teachers WHERE student_id=? AND teacher_id=?', (student_id, teacher_id))
        execute('''UPDATE users SET teacher_id=(SELECT MIN(teacher_id) FROM student_teachers WHERE student_id=?)
            WHERE id=? AND teacher_id=?''', (student_id, student_id, teacher_id))
        db.commit()
        return get_user_by_id(student_id)
    except Exception:
        db.rollback()
        raise


def list_teachers():
    teachers = [public_user(row) for row in execute("SELECT * FROM users WHERE role IN ('teacher','admin') ORDER BY CASE WHEN role='admin' THEN 0 ELSE 1 END,display_name,id")]
    by_id = {teacher["id"]: teacher for teacher in teachers}
    for teacher in teachers:
        teacher["students"] = []
        teacher.pop('teacher_id', None)
    rows=execute('''SELECT u.id,u.display_name,u.email,u.level,u.is_active,u.learning_mode,u.teacher_id,
        st.teacher_id AS assigned_teacher_id
        FROM users u JOIN student_teachers st ON st.student_id=u.id WHERE u.role='student' ORDER BY u.display_name,u.id,st.teacher_id''').fetchall()
    assignments={}
    for row in rows:assignments.setdefault(row['id'],[]).append(row['assigned_teacher_id'])
    for row in rows:
        item=dict(row);teacher_id=item.pop('assigned_teacher_id');item['teacher_ids']=assignments[row['id']]
        if teacher_id in by_id:by_id[teacher_id]['students'].append(item)
    return teachers


def delete_teacher(teacher_id):
    db = get_db()
    try:
        teacher=get_user_by_id(teacher_id)
        if not teacher or teacher['role']!='teacher':return False
        execute('DELETE FROM student_teachers WHERE teacher_id=?',(teacher_id,))
        execute('''UPDATE users SET teacher_id=(SELECT MIN(st.teacher_id) FROM student_teachers st WHERE st.student_id=users.id)
            WHERE teacher_id=?''',(teacher_id,))
        deleted = execute("DELETE FROM users WHERE id=? AND role='teacher'", (teacher_id,)).rowcount
        db.commit()
        return bool(deleted)
    except Exception:
        db.rollback()
        raise
