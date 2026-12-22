"""Revocable bearer links limited to one student's whiteboards."""
import hashlib
import re
import secrets

from auth_storage import execute, get_db, now_iso, encrypt_credential, decrypt_credential
from whiteboard_storage import BoardError, checked_owner

TOKEN=re.compile(r'^[A-Za-z0-9_-]{43}$')


def student_link(student_id,rotate=False):
    checked_owner(student_id)
    db=get_db()
    # Serialize creation and rotation without storing an unencrypted bearer token.
    execute('UPDATE users SET auth_version=auth_version WHERE id=?',(student_id,))
    row=execute('SELECT * FROM wb_student_links WHERE student_id=?',(student_id,)).fetchone()
    token=decrypt_credential(row['token_ciphertext']) if row else ''
    if token and not rotate:
        db.commit();return token
    token=secrets.token_urlsafe(32);stamp=now_iso()
    execute('''INSERT INTO wb_student_links(student_id,token_hash,token_ciphertext,created_at,updated_at)
        VALUES(?,?,?,?,?) ON CONFLICT(student_id) DO UPDATE SET token_hash=excluded.token_hash,
        token_ciphertext=excluded.token_ciphertext,updated_at=excluded.updated_at''',
        (student_id,hashlib.sha256(token.encode()).hexdigest(),encrypt_credential(token),stamp,stamp))
    db.commit();return token


def user_by_board_link(token):
    if not isinstance(token,str) or not TOKEN.fullmatch(token):
        raise BoardError('Link do tablic jest nieprawidłowy lub został wyłączony.',403)
    user=execute('''SELECT u.id,u.role,u.display_name,u.is_active FROM wb_student_links l
        JOIN users u ON u.id=l.student_id WHERE l.token_hash=?''',(hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
    if not user or user['role']!='student' or not user['is_active']:
        raise BoardError('Link do tablic jest nieprawidłowy lub został wyłączony.',403)
    return {'id':user['id'],'role':'student','display_name':user['display_name'],'is_active':True,'board_link_access':True}
