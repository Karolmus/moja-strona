import hashlib
import sqlite3
from unittest import TestCase
from unittest.mock import patch

import auth_storage
import test_whiteboard as fixtures
import whiteboard_storage as storage
from test_security import app, app_module, TEST_DB


class WhiteboardBandwidthTests(TestCase):
    def setUp(self):
        self.fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');self.fixture.setUp()
        self.client=self.fixture.client

    def tearDown(self):
        self.fixture.tearDown()

    def test_existing_blocks_and_individual_objects_can_be_edited_moved_and_deleted_together(self):
        f=self.fixture
        with patch.object(storage,'object_bucket',side_effect=lambda key:hashlib.sha256(key.encode()).digest()[0]):
            old=[f.post(f.change()).get_json()['change'] for _ in range(3)]
        with sqlite3.connect(TEST_DB) as db:
            before=dict(db.execute('SELECT bucket,payload FROM wb_chunks WHERE board_id=?',(f.board['id'],)).fetchall())
        new=f.post(f.change()).get_json()['change']
        with sqlite3.connect(TEST_DB) as db:
            after=dict(db.execute('SELECT bucket,payload FROM wb_chunks WHERE board_id=?',(f.board['id'],)).fetchall())
        for bucket,payload in before.items():self.assertEqual(after[bucket],payload)
        self.assertGreaterEqual(storage.object_bucket(new['id']),256)
        edited=f.post(f.change({**old[0]['object'],'x':30},old[0]['id'],old[0]['version'])).get_json()['change']
        rows=[edited,*old[1:],new]
        moved=self.client.post(f.path+'/move',headers=f.admin,json={'op_id':'mixed-layout-move','dx':28,'dy':28,
            'items':[{'id':row['id'],'expected_version':row['version']} for row in rows]})
        self.assertEqual(moved.status_code,200,moved.get_json())
        for row,change in zip(rows,moved.get_json()['changes']):
            self.assertEqual(change['object']['x'],row['object']['x']+28);self.assertEqual(change['order'],row['order'])
        latest=moved.get_json()['changes'][-1]
        self.assertEqual(f.post(f.change(None,latest['id'],latest['version'])).status_code,200)
        snapshot=self.client.get(f.path,headers=f.admin).get_json()
        self.assertEqual(len(snapshot['changes']),4);self.assertTrue(snapshot['changes'][-1]['deleted'])
        with sqlite3.connect(TEST_DB) as db:
            self.assertEqual(snapshot['board']['storage_bytes'],db.execute('SELECT SUM(size) FROM wb_chunks WHERE board_id=?',(f.board['id'],)).fetchone()[0])

    def test_a_single_object_edit_does_not_rewrite_unrelated_objects(self):
        f=self.fixture
        rows=[f.post(f.change()).get_json()['change'] for _ in range(12)]
        with sqlite3.connect(TEST_DB) as db:before=dict(db.execute('SELECT bucket,payload FROM wb_chunks WHERE board_id=?',(f.board['id'],)).fetchall())
        edited=f.post(f.change({**rows[0]['object'],'x':120},rows[0]['id'],rows[0]['version'])).get_json()['change']
        with sqlite3.connect(TEST_DB) as db:after=dict(db.execute('SELECT bucket,payload FROM wb_chunks WHERE board_id=?',(f.board['id'],)).fetchall())
        changed=[bucket for bucket in before if before[bucket]!=after[bucket]]
        self.assertEqual(changed,[storage.object_bucket(rows[0]['id'])]);self.assertEqual(edited['order'],rows[0]['order'])
        incremental=self.client.get(f.path+'?after=12',headers=f.admin).get_json()['changes'];self.assertEqual(incremental,[edited])

    def test_object_bucket_collisions_still_preserve_every_record(self):
        f=self.fixture
        with patch.object(storage,'object_bucket',return_value=300):
            first=f.post(f.change()).get_json()['change'];second=f.post(f.change()).get_json()['change']
            edited=f.post(f.change({**first['object'],'x':80},first['id'],first['version'])).get_json()['change']
        snapshot=self.client.get(f.path,headers=f.admin).get_json()['changes'];self.assertEqual(snapshot,[second,edited])

    def live_selects(self,path,headers):
        queries=[];original=auth_storage.get_db
        def traced():
            connection=original();connection.set_trace_callback(queries.append);return connection
        with patch.object(auth_storage,'get_db',side_effect=traced):
            response=self.client.post(path+'/live',headers=headers,json={'client_id':'bandwidth-test-peer','sequence':1})
        return response,[query for query in queries if query.lstrip().upper().startswith('SELECT')]

    def test_live_uses_two_small_fresh_queries_and_assignment_revocation_is_immediate(self):
        f=self.fixture;path=f.own_board()
        from teaching import assign_student
        with app.app_context():
            teacher=auth_storage.create_user('bandwidth-teacher-'+f.board['id'],'Nauczyciel','test-password',role='teacher')
            assign_student(f.student_id,teacher['id']);headers={'Authorization':'Bearer '+app_module.create_auth_token(teacher)}
        response,queries=self.live_selects(path,headers)
        self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(len(queries),2,queries)
        self.assertFalse(any('SUM(' in query or 'wb_images' in query for query in queries))
        with app.app_context():
            auth_storage.execute('DELETE FROM student_teachers WHERE student_id=? AND teacher_id=?',(f.student_id,teacher['id']));auth_storage.get_db().commit()
        response,_=self.live_selects(path,headers);self.assertEqual(response.status_code,403)

    def test_scoped_student_links_use_two_queries_and_rotated_links_fail_immediately(self):
        f=self.fixture;path=f.own_board()
        token=self.client.post(f'/api/boards/students/{f.student_id}/access-link',headers=f.admin,json={}).get_json()['token']
        response,queries=self.live_selects(path,{'X-Board-Access':token})
        self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(len(queries),2,queries)
        self.client.post(f'/api/boards/students/{f.student_id}/access-link',headers=f.admin,json={'rotate':True})
        response,_=self.live_selects(path,{'X-Board-Access':token});self.assertEqual(response.status_code,403)
