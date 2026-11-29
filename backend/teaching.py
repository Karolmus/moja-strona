"""Teacher accounts and single-teacher student assignments."""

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


def can_manage_student(user, student_id):
    student = get_user_by_id(student_id)
    return bool(student and student["role"] == "student" and (
        user["role"] == "admin" or user["role"] == "teacher" and student.get("teacher_id") == user["id"]))


def assign_student(student_id, teacher_id):
    if teacher_id is not None:
        if type(teacher_id) is not int:
            raise ValueError("Wybierz nauczyciela.")
        teacher = get_user_by_id(teacher_id)
        if not teacher or teacher["role"] != "teacher" or not teacher["is_active"]:
            raise ValueError("Nie znaleziono aktywnego nauczyciela.")
    student = get_user_by_id(student_id)
    if not student or student["role"] != "student":
        raise ValueError("Nie znaleziono ucznia.")
    execute("UPDATE users SET teacher_id=? WHERE id=? AND role='student'", (teacher_id, student_id))
    get_db().commit()
    return get_user_by_id(student_id)


def list_teachers():
    teachers = [public_user(row) for row in execute("SELECT * FROM users WHERE role='teacher' ORDER BY display_name,id")]
    by_id = {teacher["id"]: teacher for teacher in teachers}
    for teacher in teachers:
        teacher["students"] = []
    for row in execute("SELECT id,display_name,level,teacher_id FROM users WHERE role='student' AND teacher_id IS NOT NULL ORDER BY display_name,id"):
        if row["teacher_id"] in by_id:
            by_id[row["teacher_id"]]["students"].append(dict(row))
    return teachers


def delete_teacher(teacher_id):
    db = get_db()
    try:
        execute("UPDATE users SET teacher_id=NULL WHERE teacher_id=?", (teacher_id,))
        deleted = execute("DELETE FROM users WHERE id=? AND role='teacher'", (teacher_id,)).rowcount
        db.commit()
        return bool(deleted)
    except Exception:
        db.rollback()
        raise
