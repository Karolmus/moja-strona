import io
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from unittest import TestCase
from unittest.mock import patch

from flask import Flask
from PIL import Image

from test_security import TEST_DB, app, app_module
from auth_storage import create_user, execute, get_db
from whiteboard_image_maintenance import JOB, archived_image, compact_aged_images, register_image_maintenance
from whiteboard_storage import create_board, store_image


class ImageMaintenanceTests(TestCase):
    @classmethod
    def setUpClass(cls):
        with Image.effect_noise((3000, 1800), 25).convert('RGB') as image, io.BytesIO() as output:
            image.save(output, 'JPEG', quality=98)
            cls.raw = output.getvalue()

    def setUp(self):
        self.now = datetime.now(timezone.utc)
        with app.app_context():
            for table in ['wb_presence', 'wb_image_refs', 'wb_images', 'wb_image_blobs', 'wb_assets', 'wb_chunks', 'wb_objects', 'wb_boards']:
                execute(f'DELETE FROM {table}')
            execute('DELETE FROM wb_image_jobs')
            get_db().commit()
            owner = create_user('image-age-' + secrets.token_hex(5), 'Uczeń testowy', 'test-password')
            self.owner = owner['id']
            self.auth = {'Authorization': 'Bearer ' + app_module.create_auth_token(owner)}

    def board(self, days=15, raw=None):
        with app.app_context():
            board = create_board('Kompresja', self.owner)
            execute('UPDATE wb_boards SET created_at=? WHERE id=?', ((self.now-timedelta(days=days)).isoformat(), board['id']))
            get_db().commit()
            store_image(board['id'], 'image-0001', raw or self.raw, 'image/jpeg')
            return board['id']

    def run_job(self, **kwargs):
        with app.app_context():
            return compact_aged_images(now=self.now, **kwargs)

    def image(self, board):
        with app.app_context():
            return dict(execute('''SELECT i.*,b.data AS payload FROM wb_images i JOIN wb_image_blobs b ON i.blob_id=b.id
                WHERE i.board_id=? AND i.id='image-0001' ''', (board,)).fetchone())

    def test_only_older_than_fourteen_days_is_compacted_once_without_changing_image_ids_or_board_content(self):
        old, boundary, recent = self.board(), self.board(14), self.board(13)
        with app.app_context():
            before = dict(execute('SELECT * FROM wb_boards WHERE id=?', (old,)).fetchone())
        result = self.run_job()
        self.assertEqual((result['processed'], result['compressed']), (1, 1))
        value = self.image(old)
        self.assertEqual((value['id'], value['mime'], value['archive_version']), ('image-0001', 'image/webp', 1))
        self.assertLess(value['size'], len(self.raw) * .9)
        with Image.open(io.BytesIO(value['payload'])) as image:
            self.assertLessEqual(max(image.size), 2560)
            self.assertLessEqual(image.width * image.height, 4_000_000)
        for board in [boundary, recent]:
            self.assertEqual(bytes(self.image(board)['payload']), self.raw)
        with app.app_context():
            self.assertEqual(dict(execute('SELECT * FROM wb_boards WHERE id=?', (old,)).fetchone()), before)
            again = compact_aged_images(now=self.now+timedelta(seconds=3601), max_images=1)
        self.assertEqual(again['processed'], 1)  # The exact boundary is now eligible, not the already archived image.
        self.assertEqual(bytes(self.image(old)['payload']), bytes(value['payload']))

    def test_shared_original_is_kept_for_a_recent_board_and_reclaimed_when_no_longer_referenced(self):
        old, recent = self.board(), self.board(1)
        original = self.image(old)['blob_id']
        self.run_job()
        self.assertEqual(bytes(self.image(recent)['payload']), self.raw)
        with app.app_context():
            self.assertIsNotNone(execute('SELECT id FROM wb_image_blobs WHERE id=?', (original,)).fetchone())
            execute('UPDATE wb_boards SET created_at=? WHERE id=?', ((self.now-timedelta(days=16)).isoformat(), recent))
            get_db().commit()
            compact_aged_images(now=self.now+timedelta(seconds=3601))
            self.assertIsNone(execute('SELECT id FROM wb_image_blobs WHERE id=?', (original,)).fetchone())
        self.assertEqual(self.image(old)['blob_id'], self.image(recent)['blob_id'])

    def test_deleted_images_remain_available_for_undo_and_download_under_the_same_id(self):
        board = self.board()
        with app.app_context():
            execute('UPDATE wb_images SET is_deleted=1 WHERE board_id=?', (board,))
            get_db().commit()
        self.run_job()
        value = self.image(board)
        self.assertEqual(value['is_deleted'], 1)
        previous = app_module.RATE_LIMIT_ENABLED
        app_module.RATE_LIMIT_ENABLED = False
        try:
            response = app.test_client().get(f'/api/boards/{board}/images/image-0001', headers=self.auth)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data, bytes(value['payload']))
            self.assertEqual(response.mimetype, 'image/webp')
        finally:
            app_module.RATE_LIMIT_ENABLED = previous

    def test_lease_batch_limits_and_retry_after_worker_restart(self):
        for _ in range(3):
            self.board()
        with app.app_context():
            execute('INSERT INTO wb_image_jobs(id,lease_token,lease_until) VALUES(?,?,?)', (JOB, 'other-worker', self.now.timestamp()+120))
            get_db().commit()
        self.assertFalse(self.run_job()['claimed'])
        with app.app_context():
            result = compact_aged_images(now=self.now+timedelta(seconds=121), max_images=1)
        self.assertEqual(result['processed'], 1)
        self.assertTrue(result['pending'])
        self.assertFalse(self.run_job()['claimed'])

    def test_small_originals_invalid_images_and_transparency_are_preserved(self):
        with Image.new('RGBA', (120, 80), (255, 0, 0, 128)) as image, io.BytesIO() as output:
            image.save(output, 'PNG')
            original = output.getvalue()
        encoded = archived_image(original) or original
        with Image.open(io.BytesIO(encoded)) as image:
            self.assertEqual(image.convert('RGBA').getpixel((60, 40))[3], 128)
        board = self.board(raw=b'invalid image')
        self.assertEqual(self.run_job()['compressed'], 0)
        self.assertEqual(bytes(self.image(board)['payload']), b'invalid image')

    def test_orientation_is_applied_before_removing_metadata(self):
        with Image.effect_noise((1000, 600), 25).convert('RGB') as image, io.BytesIO() as output:
            exif = Image.Exif();exif[274] = 6
            image.save(output, 'JPEG', quality=100, exif=exif)
            encoded = archived_image(output.getvalue())
        with Image.open(io.BytesIO(encoded)) as image:
            self.assertEqual(image.size, (600, 1000))

    def test_background_worker_is_started_only_once_after_successful_board_access(self):
        demo = Flask(__name__)
        demo.config['WHITEBOARD_IMAGE_MAINTENANCE_ENABLED'] = True
        demo.add_url_rule('/api/boards', endpoint='boards', view_func=lambda: 'ok')
        demo.add_url_rule('/api/boards/private', endpoint='private', view_func=lambda: ('denied', 401))
        register_image_maintenance(demo)
        with patch('whiteboard_image_maintenance.threading.Thread') as thread:
            client = demo.test_client();client.get('/api/boards/private')
            thread.assert_not_called()
            client.get('/api/boards');client.get('/api/boards')
            thread.assert_called_once()
            thread.return_value.start.assert_called_once()
            state=demo.extensions['whiteboard_image_maintenance']
            with patch('whiteboard_image_maintenance.compact_aged_images',return_value={'pending':True}) as compact, patch.object(state['stop'],'wait',side_effect=lambda delay:state['stop'].set()) as wait:
                thread.call_args.kwargs['target']()
                compact.assert_called_once();wait.assert_called_once_with(30)
