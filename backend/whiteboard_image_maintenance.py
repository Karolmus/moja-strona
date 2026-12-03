"""Bounded background compaction of uploads on boards older than two weeks."""

import hashlib
import io
import logging
import math
import os
import secrets
import threading
import time
import warnings
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageOps

from auth_storage import database_engine, execute, get_db

VERSION = 1
JOB = 'aged-board-images-v1'
INTERVAL = 3600
log = logging.getLogger(__name__)


def init_image_maintenance_db(db):
    if database_engine() == 'postgres':
        db.execute('ALTER TABLE wb_images ADD COLUMN IF NOT EXISTS archive_version INTEGER NOT NULL DEFAULT 0')
    elif 'archive_version' not in {row['name'] for row in db.execute('PRAGMA table_info(wb_images)')}:
        db.execute('ALTER TABLE wb_images ADD COLUMN archive_version INTEGER NOT NULL DEFAULT 0')
    db.execute('CREATE INDEX IF NOT EXISTS idx_wb_images_archive ON wb_images(archive_version,board_id)')
    db.execute('''CREATE TABLE IF NOT EXISTS wb_image_jobs (
        id TEXT PRIMARY KEY, lease_token TEXT NOT NULL DEFAULT '',
        lease_until DOUBLE PRECISION NOT NULL DEFAULT 0, run_after DOUBLE PRECISION NOT NULL DEFAULT 0)''')


def archived_image(raw):
    with warnings.catch_warnings():
        warnings.simplefilter('error', Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw)) as image:
            if image.format not in {'PNG', 'JPEG', 'WEBP'} or getattr(image, 'is_animated', False):
                raise ValueError('Unsupported image')
            if image.width * image.height > 16_000_000 or max(image.size) > 8192:
                raise ValueError('Image exceeds decode limits')
            ImageOps.exif_transpose(image, in_place=True)
            ratio = min(1, 2560 / max(image.size), math.sqrt(4_000_000 / (image.width * image.height)))
            image.thumbnail((max(1, round(image.width * ratio)), max(1, round(image.height * ratio))), Image.Resampling.LANCZOS, reducing_gap=3)
            mode = 'RGBA' if 'A' in image.getbands() or 'transparency' in image.info else 'RGB'
            with image.convert(mode) as converted, io.BytesIO() as output:
                converted.save(output, 'WEBP', quality=82, method=4)
                result = output.getvalue()
    return result if len(result) <= len(raw) * .9 else None


def _claim(timestamp):
    token = secrets.token_hex(16)
    execute('INSERT INTO wb_image_jobs(id) VALUES(?) ON CONFLICT(id) DO NOTHING', (JOB,))
    row = execute('''UPDATE wb_image_jobs SET lease_token=?,lease_until=?
        WHERE id=? AND lease_until<=? AND run_after<=? RETURNING id''',
        (token, timestamp + 120, JOB, timestamp, timestamp)).fetchone()
    get_db().commit()
    return token if row else None


def _apply(row, replacement):
    db = get_db()
    original_blob = row['blob_id']
    digest = hashlib.sha256(replacement).hexdigest() if replacement else original_blob
    try:
        if replacement:
            execute('INSERT INTO wb_image_blobs(id,mime,data,size) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
                    (digest, 'image/webp', replacement, len(replacement)))
        changed = execute('''UPDATE wb_images SET archive_version=?,blob_id=?,mime=?,size=?,data=?
            WHERE board_id=? AND id=? AND archive_version<? AND COALESCE(blob_id,'')=? RETURNING id''',
            (VERSION, digest, 'image/webp' if replacement else row['mime'], len(replacement) if replacement else row['size'],
             b'' if replacement else bytes(row['inline_data']), row['board_id'], row['id'], VERSION, original_blob or '')).fetchone()
        # Stable image IDs preserve drawings and undo; only unreferenced binary payloads are reclaimed.
        for key in {original_blob, digest} - {None}:
            execute('DELETE FROM wb_image_blobs WHERE id=? AND NOT EXISTS(SELECT 1 FROM wb_images WHERE blob_id=?)', (key, key))
        db.commit()
        return bool(changed)
    except Exception:
        db.rollback()
        raise


def compact_aged_images(*, now=None, max_images=10, budget_seconds=5):
    now = now or datetime.now(timezone.utc)
    timestamp = now.timestamp()
    stats = {'processed': 0, 'compressed': 0, 'saved_bytes': 0, 'pending': False, 'claimed': False}
    token = _claim(timestamp)
    if not token:
        return stats
    stats['claimed'] = True
    cutoff = (now - timedelta(days=14)).isoformat()
    start = time.monotonic()
    failed = False
    try:
        while stats['processed'] < max_images and time.monotonic() - start < budget_seconds:
            row = execute('''SELECT i.board_id,i.id,i.blob_id,i.mime,i.size,i.data AS inline_data,
                COALESCE(b.data,i.data) AS data FROM wb_images i JOIN wb_boards w ON w.id=i.board_id
                LEFT JOIN wb_image_blobs b ON b.id=i.blob_id
                WHERE i.archive_version<? AND w.created_at<? ORDER BY w.created_at,i.board_id,i.id LIMIT 1''', (VERSION, cutoff)).fetchone()
            if row is None:
                break
            try:
                replacement = archived_image(bytes(row['data']))
            except (OSError, ValueError, SyntaxError, Image.DecompressionBombWarning, Image.DecompressionBombError):
                log.warning('Preserving undecodable whiteboard upload on board %s', row['board_id'])
                replacement = None
            if _apply(row, replacement):
                stats['processed'] += 1
                if replacement:
                    stats['compressed'] += 1
                    stats['saved_bytes'] += row['size'] - len(replacement)
        stats['pending'] = execute('''SELECT 1 FROM wb_images i JOIN wb_boards w ON w.id=i.board_id
            WHERE i.archive_version<? AND w.created_at<? LIMIT 1''', (VERSION, cutoff)).fetchone() is not None
        return stats
    except Exception:
        failed = True
        get_db().rollback()
        raise
    finally:
        delay = 600 if failed else 30 if stats['pending'] else INTERVAL
        execute('UPDATE wb_image_jobs SET lease_token=\'\',lease_until=0,run_after=? WHERE id=? AND lease_token=?',
                (timestamp + delay, JOB, token))
        get_db().commit()


def register_image_maintenance(app):
    app.config.setdefault('WHITEBOARD_IMAGE_MAINTENANCE_ENABLED', os.environ.get('WHITEBOARD_IMAGE_MAINTENANCE_ENABLED', 'true').lower() not in {'false', '0', 'no'})
    state = {'lock': threading.Lock(), 'started': False, 'stop': threading.Event()}
    app.extensions['whiteboard_image_maintenance'] = state

    def worker():
        while not state['stop'].is_set():
            delay = INTERVAL
            try:
                with app.app_context():
                    stats = compact_aged_images()
                    if stats['pending']:
                        delay = 30
            except Exception:
                log.exception('Whiteboard image maintenance failed; retrying later')
                delay = 600
            state['stop'].wait(delay)

    @app.after_request
    def start_worker(response):
        from flask import request
        if response.status_code >= 400 or not request.path.startswith(('/api/boards', '/api/admin/boards')) or not app.config['WHITEBOARD_IMAGE_MAINTENANCE_ENABLED']:
            return response
        with state['lock']:
            if not state['started']:
                thread = threading.Thread(target=worker, daemon=True, name='whiteboard-image-maintenance')
                try:
                    thread.start()
                except (RuntimeError, OSError):
                    log.exception('Could not start whiteboard image maintenance')
                else:
                    state['started'] = True
        return response
