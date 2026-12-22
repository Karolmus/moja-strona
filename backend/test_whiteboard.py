import io
import json
import secrets
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase
from unittest.mock import patch

from PIL import Image
from test_security import TEST_DB, app, app_module
from auth_storage import create_user, init_auth_db


class WhiteboardTests(TestCase):
    def setUp(self):
        self.previous_rate = app_module.RATE_LIMIT_ENABLED
        app_module.RATE_LIMIT_ENABLED = False
        self.client = app.test_client()
        import whiteboard_live
        with whiteboard_live._lock:
            whiteboard_live._rooms.clear()
        with sqlite3.connect(TEST_DB) as db:
            for table in ["wb_presence", "wb_image_refs", "wb_images", "wb_image_blobs", "wb_assets", "wb_chunks", "wb_objects", "wb_boards"]:
                db.execute(f"DELETE FROM {table}")
        with app.app_context():
            admin = create_user("wb-admin-"+secrets.token_hex(4), "Admin", "test-password", role="admin")
            student = create_user("wb-student-"+secrets.token_hex(4), "Uczeń", "test-password")
            protected = create_user('wb-owner-'+secrets.token_hex(4),'Właściciel tablicy','test-password')
            self.board_owner_id=protected['id']
            self.admin = {"Authorization": "Bearer "+app_module.create_auth_token(admin)}
            self.student = {"Authorization": "Bearer "+app_module.create_auth_token(student)}
            self.student_id=student["id"]
        self.board = self.client.post("/api/admin/boards", json={"title": "Lekcja",'owner_id':self.board_owner_id}, headers=self.admin).get_json()["board"]
        self.path = "/api/admin/boards/"+self.board["id"]

    def tearDown(self):
        app_module.RATE_LIMIT_ENABLED = self.previous_rate

    def value(self):
        return {"type":"pen", "x":1, "y":2, "color":"#202631", "stroke":2, "points":[0,0,30,40]}

    def change(self, value="default", object_id=None, expected=0, op_id=None):
        return {"id":object_id or secrets.token_hex(16), "op_id":op_id or secrets.token_hex(16),
                "expected_version":expected, "object":self.value() if value=="default" else value}

    def post(self, data):
        return self.client.post(self.path+"/objects", json=data, headers=self.admin)

    def test_previous_homework_is_the_immediate_earlier_board_for_the_same_student(self):
        own=self.own_board();first=own.rsplit('/',1)[1]
        second=self.client.post('/api/boards',headers=self.admin,json={'owner_id':self.student_id,'title':'Następne zajęcia'}).get_json()['board']['id']
        third=self.client.post('/api/boards',headers=self.admin,json={'owner_id':self.student_id,'title':'Kolejne zajęcia'}).get_json()['board']['id']
        with sqlite3.connect(TEST_DB) as db:
            for key,stamp,text in [(first,'2026-01-01T10:00:00+00:00','Zadania 4 i 5.'),(second,'2026-01-02T10:00:00+00:00',''),(third,'2026-01-03T10:00:00+00:00','Nowa praca.')]:
                db.execute('UPDATE wb_boards SET created_at=?,homework=? WHERE id=?',(stamp,text,key))
            db.execute('UPDATE wb_boards SET created_at=?,homework=? WHERE id=?',('2026-01-02T15:00:00+00:00','Prywatna praca innego ucznia.',self.board['id']))
        link=self.client.post(f'/api/boards/students/{self.student_id}/access-link',headers=self.admin,json={}).get_json()['token']
        for headers in [self.admin,self.student,{'X-Board-Access':link}]:
            self.assertIsNone(self.client.get(own+'/info',headers=headers).get_json()['previous_homework'])
            previous=self.client.get('/api/boards/'+second+'/info',headers=headers).get_json()['previous_homework']
            self.assertEqual((previous['id'],previous['homework']),(first,'Zadania 4 i 5.'))
            previous=self.client.get('/api/boards/'+third+'/info',headers=headers).get_json()['previous_homework']
            self.assertEqual((previous['id'],previous['homework']),(second,''))
        self.assertEqual(self.client.get(self.path+'/info',headers=self.student).status_code,403)
        self.assertEqual(self.client.get('/api/boards/'+second+'/info').status_code,401)
        self.assertNotIn('previous_homework',self.client.get('/api/boards/'+third,headers=self.student).get_json()['board'])

    def test_all_routes_are_admin_only_including_images_and_presence(self):
        routes = [("get", "/api/admin/boards"), ("post", "/api/admin/boards"),
                  ("get", self.path), ("post", self.path+"/objects"), ("post", self.path+"/style"),
                  ("post", self.path+"/presence"), ("post", self.path+"/images"),
                  ("get", self.path+"/images/"+"a"*32)]
        for method, path in routes:
            with self.subTest(path=path,method=method):
                self.assertEqual(getattr(self.client,method)(path).status_code,401)
                self.assertEqual(getattr(self.client,method)(path,headers=self.student).status_code,403)

    def test_incremental_sync_and_persistent_snapshot(self):
        first = self.post(self.change()).get_json()["change"]
        second = self.post(self.change()).get_json()["change"]
        self.assertEqual((first["version"],second["version"]),(1,2))
        result = self.client.get(self.path+"?after=1",headers=self.admin)
        self.assertEqual([item["id"] for item in result.get_json()["changes"]],[second["id"]])
        self.assertIn("no-store",result.headers["Cache-Control"])
        self.assertEqual(self.client.get(self.path+"?after=2",headers=self.admin).get_json()["changes"],[])
        with app.app_context():
            init_auth_db()
        snapshot = self.client.get(self.path,headers=self.admin).get_json()
        self.assertEqual(len(snapshot["changes"]),2)
        self.assertEqual(snapshot["board"]["title"],"Lekcja")

    def test_collections_sort_by_creation_not_recent_edits(self):
        second=self.client.post('/api/admin/boards',json={'title':'Nowsza','owner_id':self.board_owner_id},headers=self.admin).get_json()['board']
        with sqlite3.connect(TEST_DB) as db:
            db.execute('UPDATE wb_boards SET created_at=?,updated_at=? WHERE id=?',('2026-11-01T10:00:00+00:00','2026-11-30T10:00:00+00:00',self.board['id']))
            db.execute('UPDATE wb_boards SET created_at=? WHERE id=?',('2026-11-20T10:00:00+00:00',second['id']))
        response=self.client.get('/api/admin/boards?owner_id='+str(self.board_owner_id),headers=self.admin).get_json()
        self.assertEqual([board['id'] for board in response['boards']],[second['id'],self.board['id']])

    def test_homework_is_saved_with_the_lesson_and_visible_only_to_its_student(self):
        own=self.own_board();original=self.client.get(own+'/info',headers=self.student).get_json()['board']
        self.assertEqual((original['homework'],original['homework_version']),('',0))
        text='Lekcja 9: zadania 4.1, 4.2 i 7.\nPrześlij rozwiązania na Discordzie.'
        saved=self.client.patch(own+'/homework',headers=self.admin,json={'homework':text,'expected_version':0})
        self.assertEqual(saved.status_code,200,saved.get_json());board=saved.get_json()['board']
        self.assertEqual((board['homework'],board['homework_version']),(text,1))
        self.assertEqual((board['created_at'],board['revision']),(original['created_at'],original['revision']))
        student_boards=self.client.get('/api/boards',headers=self.student).get_json()['boards']
        self.assertEqual(next(row['homework'] for row in student_boards if row['id']==board['id']),text)
        self.assertEqual(self.client.get(self.path+'/info',headers=self.student).status_code,403)
        month=board['created_at'][:7]
        staff_boards=self.client.get('/api/boards/calendar?month='+month,headers=self.admin).get_json()['boards']
        self.assertEqual(next(row['homework'] for row in staff_boards if row['id']==board['id']),text)
        self.client.patch(own+'/info',headers=self.admin,json={'title':'Nowy temat'})
        with app.app_context():init_auth_db()
        retained=self.client.get(own+'/info',headers=self.student).get_json()['board']
        self.assertEqual((retained['title'],retained['homework'],retained['homework_version']),('Nowy temat',text,1))

    def test_homework_validates_plain_text_and_versions_and_prevents_overwriting_another_teacher(self):
        own=self.own_board();route=own+'/homework'
        response=self.client.patch(route,headers=self.admin,json={'homework':'  Zadania 1-3.\r\nZeszyt.  ','expected_version':0})
        self.assertEqual(response.get_json()['board']['homework'],'Zadania 1-3.\nZeszyt.')
        conflict=self.client.patch(route,headers=self.admin,json={'homework':'Nie nadpisuj.','expected_version':0})
        self.assertEqual(conflict.status_code,409);self.assertEqual(conflict.get_json()['current'],{'homework':'Zadania 1-3.\nZeszyt.','homework_version':1})
        invalid=[None,[],{'homework':None,'expected_version':1},{'homework':[],'expected_version':1},{'homework':'x'*2001,'expected_version':1},
                 {'homework':'x\x00y','expected_version':1},{'homework':'x','expected_version':True},{'homework':'x','expected_version':-1},
                 {'homework':'x','expected_version':'1'},{'homework':'x'},{'expected_version':1}]
        for data in invalid:
            response=self.client.patch(route,headers=self.admin,json=data)
            self.assertEqual(response.status_code,400,(data,response.get_json()))
        boundary=self.client.patch(route,headers=self.admin,json={'homework':'ą'*2000,'expected_version':1})
        self.assertEqual(boundary.status_code,200)
        cleared=self.client.patch(route,headers=self.admin,json={'homework':' \n ','expected_version':2})
        self.assertEqual((cleared.get_json()['board']['homework'],cleared.get_json()['board']['homework_version']),('',3))

    def test_only_assigned_staff_can_edit_homework_including_when_students_use_a_permanent_link(self):
        own=self.own_board();route=own+'/homework';data={'homework':'Zadania 1 i 2.','expected_version':0}
        with app.app_context():
            from teaching import assign_student_teachers
            tutors=[create_user('homework-tutor-'+secrets.token_hex(5),'Nauczyciel','test-password',role='teacher') for _ in range(2)]
            assign_student_teachers(self.student_id,[tutors[0]['id']])
            headers=[{'Authorization':'Bearer '+app_module.create_auth_token(tutor)} for tutor in tutors]
        self.assertEqual(self.client.patch(route,json=data).status_code,401)
        self.assertEqual(self.client.patch(route,headers=self.student,json=data).status_code,403)
        self.assertEqual(self.client.patch(route,headers=headers[1],json=data).status_code,403)
        saved=self.client.patch(route,headers=headers[0],json=data)
        self.assertEqual(saved.status_code,200,saved.get_json())
        link=self.client.post(f'/api/boards/students/{self.student_id}/access-link',headers=self.admin,json={}).get_json()['token']
        guest={'X-Board-Access':link}
        self.assertEqual(self.client.get(own+'/info',headers=guest).get_json()['board']['homework'],data['homework'])
        self.assertEqual(self.client.patch(route,headers=guest,json={**data,'expected_version':1}).status_code,401)
        self.assertEqual(self.client.get('/api/boards/'+self.board['id']+'/info',headers=guest).status_code,403)
        self.assertEqual(self.client.get(own+'/info',headers=headers[1]).status_code,403)

    def test_staff_calendar_collects_all_assigned_students_without_leaking_other_teachers_or_duplicate_shared_students(self):
        with app.app_context():
            from teaching import assign_student_teachers
            tutors=[create_user('calendar-tutor-'+secrets.token_hex(6),'Nauczyciel','test-password',role='teacher') for _ in range(2)]
            pupils=[create_user('calendar-student-'+secrets.token_hex(6),'Uczeń '+str(i),'test-password',teacher_id=tutors[0 if i<2 else 1]['id']) for i in range(3)]
            assign_student_teachers(pupils[0]['id'],[tutor['id'] for tutor in tutors])
            headers=[{'Authorization':'Bearer '+app_module.create_auth_token(tutor)} for tutor in tutors]
        boards=[self.client.post('/api/boards',headers=self.admin,json={'title':'Lekcja '+str(i),'owner_id':pupil['id']}).get_json()['board'] for i,pupil in enumerate(pupils)]
        with sqlite3.connect(TEST_DB) as db:
            db.execute('UPDATE wb_boards SET created_at=?',('2026-11-12T10:00:00+00:00',))
        route='/api/boards/calendar?month=2026-11'
        for index,expected in [(0,[boards[0]['id'],boards[1]['id']]),(1,[boards[0]['id'],boards[2]['id']])]:
            response=self.client.get(route,headers=headers[index]);self.assertEqual(response.status_code,200)
            items=response.get_json()['boards'];self.assertCountEqual([item['id'] for item in items],expected)
            for item in items:
                self.assertEqual(item['student_name'],next(pupil['display_name'] for pupil in pupils if pupil['id']==item['owner_id']))
                self.assertNotIn('email',item);self.assertNotIn('password_hash',item);self.assertNotIn('objects',item)
        self.assertCountEqual([item['id'] for item in self.client.get(route,headers=self.admin).get_json()['boards']],[self.board['id']]+[board['id'] for board in boards])
        self.assertEqual(self.client.get(route).status_code,401);self.assertEqual(self.client.get(route,headers=self.student).status_code,403)
        token=self.client.post(f'/api/boards/students/{self.student_id}/access-link',headers=self.admin,json={}).get_json()['token']
        self.assertEqual(self.client.get(route,headers={'X-Board-Access':token}).status_code,401)
        with app.app_context():assign_student_teachers(pupils[0]['id'],[tutors[1]['id']])
        self.assertEqual([item['id'] for item in self.client.get(route,headers=headers[0]).get_json()['boards']],[boards[1]['id']])

    def test_staff_calendar_uses_full_warsaw_weeks_at_month_and_daylight_saving_boundaries(self):
        stamps=['2026-02-22T22:59:59+00:00','2026-02-22T23:00:00+00:00','2026-04-05T21:59:59+00:00','2026-04-05T22:00:00+00:00']
        boards=[self.client.post('/api/boards',headers=self.admin,json={'title':'Granica '+str(i),'owner_id':self.student_id}).get_json()['board'] for i in range(4)]
        with sqlite3.connect(TEST_DB) as db:
            db.execute('UPDATE wb_boards SET created_at=? WHERE id=?',('2026-01-01T10:00:00+00:00',self.board['id']))
            for board,stamp in zip(boards,stamps):db.execute('UPDATE wb_boards SET created_at=? WHERE id=?',(stamp,board['id']))
        response=self.client.get('/api/boards/calendar?month=2026-03',headers=self.admin)
        self.assertEqual(response.status_code,200);self.assertCountEqual([item['id'] for item in response.get_json()['boards']],[boards[1]['id'],boards[2]['id']])
        for month in ['', '2026-00','2026-13','0000-01','9999-12','2026-1','bad']:
            self.assertEqual(self.client.get('/api/boards/calendar?month='+month,headers=self.admin).status_code,400)

    def test_staff_calendar_has_no_hundred_board_cutoff_across_students(self):
        stamp='2026-11-12T10:00:00+00:00'
        ids=[secrets.token_hex(16) for _ in range(101)]
        with sqlite3.connect(TEST_DB) as db:
            db.execute('UPDATE wb_boards SET created_at=?',('2026-01-01T10:00:00+00:00',))
            db.executemany('INSERT INTO wb_boards(id,title,owner_id,created_at,updated_at,storage_format) VALUES(?,?,?,?,?,1)',
                [(key,'Tablica '+str(i),self.student_id if i%2 else self.board_owner_id,stamp,stamp) for i,key in enumerate(ids)])
        response=self.client.get('/api/boards/calendar?month=2026-11',headers=self.admin)
        self.assertEqual(response.status_code,200);self.assertCountEqual([item['id'] for item in response.get_json()['boards']],ids)

    def test_board_metadata_includes_total_size_and_delete_is_staff_only_and_cleans_related_data(self):
        own=self.own_board();board_id=own.rsplit('/',1)[1]
        self.client.post(own+'/objects',json=self.change(),headers=self.admin)
        raw=io.BytesIO();Image.new('RGB',(2,2),'red').save(raw,format='PNG');raw=raw.getvalue()
        upload=self.client.post(own+'/images',data=raw,content_type='image/png',headers=self.admin);self.assertEqual(upload.status_code,201)
        snapshot=self.client.get(own,headers=self.student).get_json()['board']
        self.assertGreater(snapshot['storage_bytes'],0);self.assertEqual(snapshot['image_bytes'],len(raw))
        self.assertEqual(snapshot['total_bytes'],snapshot['storage_bytes']+len(raw))
        listing=self.client.get('/api/boards',headers=self.student).get_json()['boards'];self.assertEqual(listing[0]['total_bytes'],snapshot['total_bytes'])
        self.assertEqual(self.client.delete(own).status_code,401)
        self.assertEqual(self.client.delete(own,headers=self.student).status_code,403)
        token=self.client.post(f'/api/boards/students/{self.student_id}/access-link',json={},headers=self.admin).get_json()['token']
        self.assertEqual(self.client.delete(own,headers={'X-Board-Access':token}).status_code,401)
        with app.app_context():
            from teaching import assign_student
            tutor=create_user('delete-tutor-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher')
            teacher={'Authorization':'Bearer '+app_module.create_auth_token(tutor)}
        self.assertEqual(self.client.delete(own,headers=teacher).status_code,403)
        with app.app_context():assign_student(self.student_id,tutor['id'])
        self.client.post(own+'/presence',json={'client_id':secrets.token_hex(16)},headers=self.student)
        self.client.post(own+'/live',json={'client_id':secrets.token_hex(16),'sequence':1},headers=teacher)
        self.assertEqual(self.client.delete(own,headers=teacher).status_code,200)
        self.assertEqual(self.client.get(own,headers=self.admin).status_code,404)
        self.assertEqual(self.client.get(self.path,headers=self.admin).status_code,200)
        with sqlite3.connect(TEST_DB) as db:
            for table in ['wb_objects','wb_chunks','wb_images','wb_assets','wb_presence']:
                self.assertEqual(db.execute(f'SELECT COUNT(*) FROM {table} WHERE board_id=?',(board_id,)).fetchone()[0],0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM wb_image_blobs').fetchone()[0],0)
        import whiteboard_live
        with whiteboard_live._lock:self.assertNotIn(board_id,whiteboard_live._rooms)
        self.assertEqual(self.client.get('/api/boards',headers={'X-Board-Access':token}).get_json()['boards'],[])
        self.assertEqual(self.client.delete(own,headers=self.admin).status_code,404)

    def test_deleting_a_board_keeps_shared_uploaded_images_until_the_last_reference_is_deleted(self):
        raw=io.BytesIO();Image.new('RGB',(2,2),'blue').save(raw,format='PNG');raw=raw.getvalue()
        second=self.client.post('/api/boards',json={'title':'Druga tablica','owner_id':self.board_owner_id},headers=self.admin).get_json()['board']
        routes=[self.path,'/api/boards/'+second['id']]
        for route in routes:self.assertEqual(self.client.post(route+'/images',data=raw,content_type='image/png',headers=self.admin).status_code,201)
        image_id=self.client.post(routes[1]+'/images',data=raw,content_type='image/png',headers=self.admin).get_json()['image_id']
        self.assertEqual(self.client.delete(routes[0],headers=self.admin).status_code,200)
        self.assertEqual(self.client.get(routes[1]+'/images/'+image_id,headers=self.admin).data,raw)
        self.assertEqual(self.client.get('/api/admin/boards/storage',headers=self.admin).get_json()['overview']['image_bytes'],len(raw))
        self.assertEqual(self.client.delete(routes[1],headers=self.admin).status_code,200)
        self.assertEqual(self.client.get('/api/admin/boards/storage',headers=self.admin).get_json()['overview']['total_bytes'],0)

    def test_storage_report_is_admin_only_and_counts_compressed_data_and_unique_images(self):
        route='/api/admin/boards/storage'
        self.assertEqual(self.client.get(route).status_code,401)
        self.assertEqual(self.client.get(route,headers=self.student).status_code,403)
        with app.app_context():
            tutor=create_user('storage-tutor-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher')
            teacher={'Authorization':'Bearer '+app_module.create_auth_token(tutor)}
        self.assertEqual(self.client.get(route,headers=teacher).status_code,403)
        token=self.client.post(f'/api/boards/students/{self.student_id}/access-link',json={},headers=self.admin).get_json()['token']
        self.assertEqual(self.client.get(route,headers={'X-Board-Access':token}).status_code,401)
        second=self.client.post('/api/admin/boards',json={'title':'Druga lekcja','owner_id':self.board_owner_id},headers=self.admin).get_json()['board']
        self.post(self.change())
        self.client.post('/api/admin/boards/'+second['id']+'/objects',json=self.change(),headers=self.admin)
        def image(color):
            stream=io.BytesIO();Image.new('RGB',(3,2),color).save(stream,format='PNG');return stream.getvalue()
        shared,unique=image('red'),image('blue')
        for board_id,raw in [(self.board['id'],shared),(second['id'],shared),(second['id'],unique)]:
            response=self.client.post('/api/admin/boards/'+board_id+'/images',data=raw,content_type='image/png',headers=self.admin)
            self.assertEqual(response.status_code,201,response.get_json())
        with patch('whiteboard_storage.decode_block',side_effect=AssertionError('Storage reporting must not unpack board content')):
            response=self.client.get(route,headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json())
        data=response.get_json();overview=data['overview'];boards={row['id']:row for row in data['boards']}
        with sqlite3.connect(TEST_DB) as db:
            drawing_bytes=db.execute('SELECT SUM(size) FROM wb_chunks').fetchone()[0]
        self.assertEqual(overview,{'board_count':2,'drawing_bytes':drawing_bytes,'image_bytes':len(shared)+len(unique),'total_bytes':drawing_bytes+len(shared)+len(unique),
                                  'stored_total_bytes':drawing_bytes+len(shared)+len(unique),'retained_image_bytes':0})
        summary=self.client.get(route+'?summary=1',headers=self.admin).get_json()
        self.assertEqual(summary,{'overview':overview})
        self.assertEqual(self.client.get(route+'?summary=invalid',headers=self.admin).status_code,400)
        self.assertEqual(boards[self.board['id']]['image_bytes'],len(shared))
        self.assertEqual(boards[second['id']]['image_bytes'],len(shared)+len(unique))
        self.assertEqual(boards[second['id']]['student_name'],'Właściciel tablicy')
        for board in boards.values():
            self.assertEqual(board['total_bytes'],board['drawing_bytes']+board['image_bytes'])
            self.assertNotIn('changes',board);self.assertNotIn('data',board)
        for raw in ['0','-1','1.5','abc','', '1000000']:
            with self.subTest(page=raw):self.assertEqual(self.client.get(route+'?page='+raw,headers=self.admin).status_code,400)

    def test_storage_report_has_empty_totals_and_paginates_without_truncating_the_overview(self):
        with sqlite3.connect(TEST_DB) as db:db.execute('DELETE FROM wb_boards')
        route='/api/admin/boards/storage'
        empty=self.client.get(route,headers=self.admin).get_json()
        self.assertEqual(empty['overview'],{'board_count':0,'drawing_bytes':0,'image_bytes':0,'total_bytes':0,'stored_total_bytes':0,'retained_image_bytes':0})
        self.assertEqual(empty['boards'],[]);self.assertEqual(empty['page_count'],1)
        with sqlite3.connect(TEST_DB) as db:
            for i in range(51):
                db.execute('INSERT INTO wb_boards(id,title,owner_id,created_at,updated_at,storage_format) VALUES(?,?,?,?,?,1)',
                           (f'{i:032x}',f'Lekcja {i}',self.board_owner_id,f'2026-11-29T10:00:{i:02d}+00:00','2026-11-29T10:00:00+00:00'))
        first=self.client.get(route,headers=self.admin).get_json()
        second=self.client.get(route+'?page=2',headers=self.admin).get_json()
        self.assertEqual(first['overview']['board_count'],51);self.assertEqual(first['page_count'],2)
        self.assertEqual(len(first['boards']),50);self.assertEqual(len(second['boards']),1)
        self.assertEqual(first['boards'][0]['title'],'Lekcja 50');self.assertEqual(second['boards'][0]['title'],'Lekcja 0')
        self.assertEqual(self.client.get(route+'?page=999',headers=self.admin).get_json()['page'],2)

    def test_class_titles_can_be_changed_only_by_authorized_staff_without_changing_creation_date_or_content(self):
        own=self.own_board()
        self.client.post(own+'/objects',json=self.change(),headers=self.student)
        before=self.client.get(own,headers=self.admin).get_json()
        self.assertEqual(self.client.patch(own+'/info',json={'title':'Nowy tytuł'}).status_code,401)
        self.assertEqual(self.client.patch(own+'/info',json={'title':'Nowy tytuł'},headers=self.student).status_code,403)
        token=self.client.post(f'/api/boards/students/{self.student_id}/access-link',json={},headers=self.admin).get_json()['token']
        self.assertEqual(self.client.patch(own+'/info',json={'title':'Nowy tytuł'},headers={'X-Board-Access':token}).status_code,401)
        with app.app_context():
            from teaching import assign_student
            tutor=create_user('wb-tutor-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher')
            teacher={'Authorization':'Bearer '+app_module.create_auth_token(tutor)}
        self.assertEqual(self.client.patch(own+'/info',json={'title':'Nowy tytuł'},headers=teacher).status_code,403)
        with app.app_context():assign_student(self.student_id,tutor['id'])
        response=self.client.patch(own+'/info',json={'title':'  Funkcja liniowa  ','owner_id':self.board_owner_id},headers=teacher)
        self.assertEqual(response.status_code,200,response.get_json())
        after=self.client.get(own,headers=self.admin).get_json()
        self.assertEqual(after['board']['title'],'Funkcja liniowa')
        for key in ['owner_id','created_at','revision','storage_bytes','object_count']:self.assertEqual(after['board'][key],before['board'][key])
        self.assertEqual(after['changes'],before['changes'])
        for value in [None,True,[],'','   ','x'*501]:
            with self.subTest(title=value):self.assertEqual(self.client.patch(own+'/info',json={'title':value},headers=self.admin).status_code,400)
        self.assertEqual(self.client.get(own+'/info',headers=self.student).get_json()['board']['title'],'Funkcja liniowa')

    def test_group_move_is_atomic_retry_safe_and_checks_versions_and_boundaries(self):
        first=self.post(self.change()).get_json()['change'];second=self.post(self.change()).get_json()['change']
        data={'op_id':secrets.token_hex(16),'dx':100,'dy':80,'items':[{'id':row['id'],'expected_version':row['version']} for row in [first,second]]}
        response=self.client.post(self.path+'/move',json=data,headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json())
        moved=response.get_json()['changes'];self.assertEqual([c['object']['x'] for c in moved],[101,101])
        retry=self.client.post(self.path+'/move',json=data,headers=self.admin)
        self.assertEqual(retry.get_json()['changes'],moved)
        stale=self.client.post(self.path+'/move',json={**data,'op_id':secrets.token_hex(16)},headers=self.admin)
        self.assertEqual(stale.status_code,409)
        partial={**data,'op_id':secrets.token_hex(16),'items':[{'id':moved[0]['id'],'expected_version':moved[0]['version']},{'id':moved[1]['id'],'expected_version':second['version']}]}
        self.assertEqual(self.client.post(self.path+'/move',json=partial,headers=self.admin).status_code,409)
        current={'op_id':secrets.token_hex(16),'dx':8000,'dy':0,'items':[{'id':row['id'],'expected_version':row['version']} for row in moved]}
        self.assertEqual(self.client.post(self.path+'/move',json=current,headers=self.admin).status_code,400)
        snapshot=self.client.get(self.path,headers=self.admin).get_json()['changes']
        self.assertEqual(snapshot,moved)
        self.assertEqual(self.client.post(self.path+'/move',json=current,headers=self.student).status_code,403)

    def test_moves_and_rotations_use_the_full_250_cell_board_width(self):
        value={'type':'rect','x':6000,'y':100,'width':120,'height':80,'color':'#202631','stroke':2}
        row=self.post(self.change(value)).get_json()['change']
        data={'op_id':secrets.token_hex(16),'dx':880,'dy':0,'items':[{'id':row['id'],'expected_version':row['version']}]}
        response=self.client.post(self.path+'/move',json=data,headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json())
        moved=response.get_json()['changes'][0];self.assertEqual(moved['object']['x'],6880)
        outside={**data,'op_id':secrets.token_hex(16),'dx':1,'items':[{'id':row['id'],'expected_version':moved['version']}]}
        self.assertEqual(self.client.post(self.path+'/move',json=outside,headers=self.admin).status_code,400)
        transform={'op_id':secrets.token_hex(16),'transform':True,'items':[{'id':row['id'],'expected_version':moved['version'],'x':7000,'y':100,'rotation':90}]}
        response=self.client.post(self.path+'/move',json=transform,headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json())
        rotated=response.get_json()['changes'][0]
        outside={'op_id':secrets.token_hex(16),'transform':True,'items':[{**transform['items'][0],'expected_version':rotated['version'],'x':7001}]}
        self.assertEqual(self.client.post(self.path+'/move',json=outside,headers=self.admin).status_code,400)
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['changes'],[rotated])

    def test_lesson_range_and_default_append_and_grouped_task_metadata(self):
        own=self.own_board()
        data=self.client.get('/api/boards/lessons/tasks?course=mp&lesson=10&section=praca_domowa',headers=self.admin).get_json()['tasks']
        args={'course':'mp','lesson':10,'section':'praca_domowa','from_file':data[1]['file'],'to_file':data[2]['file']}
        result=self.client.post(own+'/lessons',json=args,headers=self.admin).get_json()
        headers=[c['object'] for c in result['changes'] if c['object']['type']=='header']
        self.assertEqual(len(headers),2);self.assertEqual(headers[0]['y'],0)
        for row in result['changes']:
            value=row['object']
            self.assertEqual(value['x']+value['width']/2,3500)
        for row in result['changes']:self.assertIn('groupId',row['object'])
        bottom=max(c['object']['y']+c['object'].get('height',0) for c in result['changes'])
        more=self.client.post(own+'/lessons',json={**args,'from_file':data[3]['file'],'to_file':data[3]['file']},headers=self.admin).get_json()
        self.assertGreaterEqual(more['changes'][0]['object']['y'],bottom+504)
        self.assertEqual(more['changes'][0]['object']['x'],2940)
        custom=self.client.post(own+'/lessons',json={**args,'from_file':data[4]['file'],'to_file':data[4]['file'],'at':{'x':280,'y':560}},headers=self.admin).get_json()
        self.assertEqual(custom['changes'][0]['object']['x'],280)
        self.assertEqual(custom['changes'][0]['object']['y'],560)
        self.assertEqual(self.client.post(own+'/lessons',json={**args,'from_file':data[3]['file'],'to_file':data[0]['file']},headers=self.admin).status_code,400)
        edge=self.client.post(own+'/lessons',json={**args,'from_file':data[5]['file'],'to_file':data[5]['file'],'at':{'x':5880,'y':840}},headers=self.admin)
        self.assertEqual(edge.status_code,200,edge.get_json())
        self.assertEqual(edge.get_json()['changes'][0]['object']['x'],5880)
        self.assertEqual(self.client.post(own+'/lessons',json={**args,'at':{'x':5881,'y':0}},headers=self.admin).status_code,400)

    def test_last_course_task_uses_existing_imports_and_creation_order_not_later_edits(self):
        own=self.own_board()
        query=own+'/last-lesson-task?course=mp'
        self.assertIsNone(self.client.get(query,headers=self.admin).get_json()['task'])
        data={'course':'mp','lesson':10,'section':'zadania','from_file':'2.webp','to_file':'3.webp'}
        tasks=self.client.get('/api/boards/lessons/tasks?course=mp&lesson=10&section=zadania',headers=self.admin).get_json()['tasks']
        data.update(from_file=tasks[1]['file'],to_file=tasks[2]['file'])
        imported=self.client.post(own+'/lessons',headers=self.admin,json=data).get_json()
        hint=self.client.get(query,headers=self.admin).get_json()['task']
        self.assertEqual((hint['course'],hint['lesson'],hint['section'],hint['file']),('mp',10,'zadania',tasks[2]['file']))
        self.assertEqual(hint['title'],[row['object']['title'] for row in imported['changes'] if row['object']['type']=='header'][-1])
        image=next(row for row in imported['changes'] if row['object']['type']=='image')
        changed=self.client.post(own+'/objects',headers=self.admin,json=self.change({**image['object'],'x':280},image['id'],image['version'])).get_json()
        self.assertIn('change',changed)
        self.assertEqual(self.client.get(query,headers=self.admin).get_json()['task']['file'],tasks[2]['file'])
        self.client.post(own+'/lessons',headers=self.admin,json={**data,'from_file':tasks[1]['file'],'to_file':tasks[1]['file']})
        self.assertEqual(self.client.get(query,headers=self.admin).get_json()['task']['file'],tasks[2]['file'])
        with app.app_context():init_auth_db()
        self.assertEqual(self.client.get(query,headers=self.admin).get_json()['task']['file'],tasks[2]['file'])
        self.assertNotIn('last_lesson_task',self.client.get(own,headers=self.student).get_json())

    def test_last_course_task_is_scoped_to_the_student_course_and_current_or_previous_boards(self):
        old=self.own_board();key=old.rsplit('/',1)[1]
        for course in ['mp','eo']:
            files=self.client.get(f'/api/boards/lessons/tasks?course={course}&lesson=1&section=zadania',headers=self.admin).get_json()['tasks']
            response=self.client.post(old+'/lessons',headers=self.admin,json={'course':course,'lesson':1,'from_file':files[0]['file'],'to_file':files[0]['file']})
            self.assertEqual(response.status_code,200,response.get_json())
        current=self.own_board();current_key=current.rsplit('/',1)[1]
        future=self.own_board();future_key=future.rsplit('/',1)[1]
        self.client.post(future+'/lessons',headers=self.admin,json={'course':'mp','lesson':2,'from_file':'1.png','to_file':'1.png'})
        self.client.post(self.path+'/lessons',headers=self.admin,json={'course':'mp','lesson':3,'from_file':'1.png','to_file':'1.png'})
        with sqlite3.connect(TEST_DB) as db:
            for board_id,stamp in [(key,'2026-01-01'),(current_key,'2026-01-02'),(future_key,'2026-01-03')]:
                db.execute('UPDATE wb_boards SET created_at=? WHERE id=?',(stamp+'T10:00:00+00:00',board_id))
        from teaching import assign_student
        with app.app_context():
            tutor=create_user('last-task-tutor-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher')
            assign_student(self.student_id,tutor['id'])
            teacher={'Authorization':'Bearer '+app_module.create_auth_token(tutor)}
        for course in ['mp','eo']:
            response=self.client.get(current+'/last-lesson-task?course='+course,headers=teacher)
            self.assertEqual(response.status_code,200,response.get_json())
            hint=response.get_json()['task'];self.assertEqual((hint['board_id'],hint['course'],hint['lesson']),(key,course,1))
        self.assertEqual(self.client.get(self.path+'/last-lesson-task?course=mp',headers=teacher).status_code,403)
        for headers,status in [({},401),(self.student,403)]:
            self.assertEqual(self.client.get(current+'/last-lesson-task?course=mp',headers=headers).status_code,status)
        link=self.client.post(f'/api/boards/students/{self.student_id}/access-link',headers=self.admin,json={}).get_json()['token']
        self.assertEqual(self.client.get(current+'/last-lesson-task?course=mp',headers={'X-Board-Access':link}).status_code,401)
        for course in ['', 'mr','mp%27']:
            self.assertEqual(self.client.get(current+'/last-lesson-task?course='+course,headers=self.admin).status_code,400)

    def test_last_course_task_skips_context_copies_and_removed_images_without_loading_unrelated_boards(self):
        own=self.own_board()
        tasks=self.client.get('/api/boards/lessons/tasks?course=mp&lesson=9&section=praca_domowa',headers=self.admin).get_json()['tasks']
        args={'course':'mp','lesson':9,'section':'praca_domowa','from_file':tasks[0]['file'],'to_file':tasks[2]['file']}
        imported=self.client.post(own+'/lessons',headers=self.admin,json=args).get_json()
        last=[row for row in imported['changes'] if row['object']['type']=='header'][-1]
        images=[row for row in imported['changes'] if row['object']['type']=='image' and row['object']['groupId']==last['id']]
        for image in images:
            response=self.client.post(own+'/objects',headers=self.admin,json=self.change(None,image['id'],image['version']))
            self.assertEqual(response.status_code,200,response.get_json())
        from whiteboard_storage import board_records
        with patch('whiteboard_materials.board_records',wraps=board_records) as read:
            hint=self.client.get(own+'/last-lesson-task?course=mp',headers=self.admin).get_json()['task']
            self.assertEqual(hint['file'],tasks[1]['file']);self.assertEqual(read.call_count,1)

    def test_rotation_roundtrips_normalizes_and_rejects_invalid_angles(self):
        value={**self.value(),'x':200,'y':200,'rotation':-270}
        row=self.post(self.change(value)).get_json()['change']
        self.assertEqual(row['object']['rotation'],90)
        current=self.client.get(self.path,headers=self.admin).get_json()['changes'][0]
        self.assertEqual(current['object'],row['object'])
        for angle in [True,'90',float('inf'),float('nan'),360001]:
            with self.subTest(angle=angle):self.assertEqual(self.post(self.change({**value,'rotation':angle})).status_code,400)
        zero=self.post(self.change({**value,'rotation':720})).get_json()['change']
        self.assertNotIn('rotation',zero['object'])

    def test_group_rotation_is_atomic_retry_safe_and_checks_rotated_boundaries(self):
        value={'type':'rect','x':100,'y':100,'width':120,'height':80,'color':'#202631','stroke':2}
        rows=[self.post(self.change(value)).get_json()['change'] for _ in range(2)]
        data={'op_id':secrets.token_hex(16),'transform':True,'items':[{'id':r['id'],'expected_version':r['version'],'x':400,'y':200+i*200,'rotation':450} for i,r in enumerate(rows)]}
        response=self.client.post(self.path+'/move',json=data,headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json());rotated=response.get_json()['changes']
        self.assertTrue(all(c['object']['rotation']==90 for c in rotated))
        self.assertEqual(self.client.post(self.path+'/move',json=data,headers=self.admin).get_json()['changes'],rotated)
        stale={**data,'op_id':secrets.token_hex(16)}
        self.assertEqual(self.client.post(self.path+'/move',json=stale,headers=self.admin).status_code,409)
        invalid={**data,'op_id':secrets.token_hex(16),'items':[{**item,'x':40,'expected_version':row['version']} for item,row in zip(data['items'],rotated)]}
        self.assertEqual(self.client.post(self.path+'/move',json=invalid,headers=self.admin).status_code,400)
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['changes'],rotated)
        move={'op_id':secrets.token_hex(16),'dx':-350,'dy':0,'items':[{'id':r['id'],'expected_version':r['version']} for r in rotated]}
        self.assertEqual(self.client.post(self.path+'/move',json=move,headers=self.admin).status_code,400)

    def test_large_selection_exceeds_default_form_limit_but_moves_and_recolors_in_batches(self):
        from whiteboard_storage import save_object
        from auth_storage import get_db
        items=[]
        with app.app_context():
            for index in range(700):
                row=save_object(self.board['id'],self.change(),commit=False)
                items.append({'id':row['id'],'expected_version':row['version']})
            get_db().commit()
        data={'op_id':secrets.token_hex(16),'items':items,'dx':28,'dy':28}
        self.assertGreater(len(json.dumps(data)),32768)
        result=self.client.post(self.path+'/move',headers=self.admin,json=data)
        self.assertEqual(result.status_code,200,result.get_json())
        self.assertEqual(len(result.get_json()['changes']),700)
        colored=self.client.post(self.path+'/style',headers=self.admin,json={'op_id':secrets.token_hex(16),'items':[
            {'id':row['id'],'expected_version':row['version'],'color':'#DC2626'} for row in result.get_json()['changes']]})
        self.assertEqual(colored.status_code,200,colored.get_json())
        self.assertEqual(len(colored.get_json()['changes']),700)
        self.assertTrue(all(row['object']['color']=='#dc2626' for row in colored.get_json()['changes']))

    def test_selection_color_is_atomic_retry_safe_persistent_and_does_not_change_geometry(self):
        values=[self.value(),{**self.value(),'type':'line'},
            {'type':'text','x':100,'y':200,'color':'#202631','fontSize':24,'text':'Notatka'},
            {'type':'formula','x':100,'y':300,'width':200,'height':40,'color':'#202631','tex':'x^2','fontSize':24},
            {'type':'diagram','shape':'axes','x':100,'y':400,'width':448,'height':392,'color':'#202631','stroke':2,'expression':'x^2','functionName':'f'},
            {'type':'diagram','shape':'number-line','x':100,'y':900,'width':448,'height':56,'color':'#202631','stroke':2}]
        rows=[self.post(self.change(value)).get_json()['change'] for value in values]
        data={'op_id':secrets.token_hex(16),'items':[{'id':row['id'],'expected_version':row['version'],'color':'#DC2626'} for row in rows]}
        response=self.client.post(self.path+'/style',headers=self.admin,json=data)
        self.assertEqual(response.status_code,200,response.get_json());colored=response.get_json()['changes']
        for old,new in zip(rows,colored):
            expected={**old['object'],'color':'#dc2626'}
            if expected.get('shape')=='axes':expected['curveColor']='#dc2626'
            self.assertEqual(new['object'],expected);self.assertEqual(new['order'],old['order'])
        self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json=data).get_json()['changes'],colored)
        with app.app_context():init_auth_db()
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['changes'],colored)
        restored=self.client.post(self.path+'/style',headers=self.admin,json={'op_id':secrets.token_hex(16),'items':[
            {'id':new['id'],'expected_version':new['version'],'color':old['object']['color'],**({'curveColor':None} if old['object'].get('shape')=='axes' else {})}
            for old,new in zip(rows,colored)]})
        self.assertEqual(restored.status_code,200,restored.get_json())
        self.assertEqual([row['object'] for row in restored.get_json()['changes']],[row['object'] for row in rows])

    def test_selection_color_rejects_stale_versions_bad_colors_and_protected_objects_without_partial_changes(self):
        first=self.post(self.change()).get_json()['change'];second=self.post(self.change()).get_json()['change']
        data={'op_id':secrets.token_hex(16),'items':[{'id':row['id'],'expected_version':row['version'],'color':'#dc2626'} for row in [first,second]]}
        newer=self.post(self.change({**second['object'],'color':'#2563eb'},second['id'],second['version'])).get_json()['change']
        snapshot=self.client.get(self.path,headers=self.admin).get_json()
        self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json=data).status_code,409)
        for bad in [None,True,[],{},'#fff','red','#ffffff00','url(x)']:
            invalid={**data,'items':[{**data['items'][0],'color':bad}]}
            self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json=invalid).status_code,400)
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['changes'],snapshot['changes'])
        image_id=self.client.post(self.path+'/images',headers=self.admin,data=self.image()).get_json()['image_id']
        protected=[{'type':'image','imageId':image_id,'x':0,'y':0,'width':200,'height':100},
            {'type':'header','x':0,'y':0,'width':840,'height':56,'color':'#202631','title':'Lekcja 1'},
            {**self.value(),'type':'erase'},
            {'type':'calculator','x':0,'y':0,'width':248,'height':362,'color':'#202631'}]
        for value in protected:
            row=self.post(self.change(value)).get_json()['change'];before=self.client.get(self.path,headers=self.admin).get_json()
            request={**data,'op_id':secrets.token_hex(16),'items':[data['items'][0],{'id':row['id'],'expected_version':row['version'],'color':'#dc2626'}]}
            self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json=request).status_code,400)
            after=self.client.get(self.path,headers=self.admin).get_json();self.assertEqual(after['changes'],before['changes']);self.assertEqual(after['board']['revision'],before['board']['revision'])

    def test_selection_color_respects_student_and_permanent_link_access(self):
        own=self.own_board();row=self.client.post(own+'/objects',headers=self.student,json=self.change()).get_json()['change']
        data={'op_id':secrets.token_hex(16),'items':[{'id':row['id'],'expected_version':row['version'],'color':'#dc2626'}]}
        changed=self.client.post(own+'/style',headers=self.student,json=data);self.assertEqual(changed.status_code,200,changed.get_json())
        self.assertEqual(self.client.post(self.path+'/style',headers=self.student,json=data).status_code,403)
        token=self.client.post(f'/api/boards/students/{self.student_id}/access-link',headers=self.admin,json={}).get_json()['token']
        changed=changed.get_json()['changes'][0]
        data={'op_id':secrets.token_hex(16),'items':[{'id':changed['id'],'expected_version':changed['version'],'color':'#15803d'}]}
        self.assertEqual(self.client.post(own+'/style',headers={'X-Board-Access':token},json=data).status_code,200)
        self.assertEqual(self.client.post(self.path.replace('/api/admin/','/api/')+'/style',headers={'X-Board-Access':token},json=data).status_code,403)

    def test_graph_curve_color_is_validated_and_survives_normal_graph_edits(self):
        value={'type':'diagram','shape':'axes','x':100,'y':100,'width':448,'height':392,'color':'#202631','curveColor':'#ABCDEF','expression':'x^2','functionName':'f'}
        row=self.post(self.change(value)).get_json()['change'];self.assertEqual(row['object']['curveColor'],'#abcdef')
        updated=self.post(self.change({**row['object'],'expression':'2*x'},row['id'],row['version']))
        self.assertEqual(updated.get_json()['change']['object']['curveColor'],'#abcdef')
        for bad in [None,True,'red','#abc','url(x)']:
            self.assertEqual(self.post(self.change({**value,'curveColor':bad})).status_code,400)

    def test_stale_edits_and_undo_cannot_overwrite_another_person(self):
        payload = self.change()
        first = self.post(payload).get_json()["change"]
        moved = {**self.value(),"x":80}
        current = self.post(self.change(moved,first["id"],1)).get_json()["change"]
        stale = self.post(self.change(None,first["id"],1))
        self.assertEqual(stale.status_code,409)
        self.assertEqual(stale.get_json()["current"],current)
        data = self.client.get(self.path,headers=self.admin).get_json()
        self.assertEqual(data["board"]["revision"],2)
        self.assertEqual(data["changes"][0]["object"]["x"],80)
        self.assertEqual(data["changes"][0]["order"],1)

    def test_retry_is_idempotent_and_deletion_is_synchronized_and_reversible(self):
        payload = self.change()
        first = self.post(payload).get_json()["change"]
        self.assertEqual(self.post(payload).get_json()["change"],first)
        deleted = self.post(self.change(None,first["id"],1)).get_json()["change"]
        self.assertTrue(deleted["deleted"])
        self.assertEqual(deleted["version"],2)
        diff = self.client.get(self.path+"?after=1",headers=self.admin).get_json()["changes"]
        self.assertEqual(diff,[deleted])
        restored = self.post(self.change(self.value(),first["id"],2)).get_json()["change"]
        self.assertFalse(restored["deleted"])
        self.assertEqual(restored["order"],1)

    def test_concurrent_clients_add_strokes_without_lost_updates(self):
        def add(_index):
            with app.test_client() as client:
                return client.post(self.path+"/objects",headers=self.admin,json=self.change()).status_code
        with ThreadPoolExecutor(max_workers=5) as pool:
            self.assertEqual(list(pool.map(add,range(15))),[200]*15)
        result=self.client.get(self.path,headers=self.admin).get_json()
        self.assertEqual(result["board"]["revision"],15)
        self.assertEqual(len(result["changes"]),15)
        self.assertEqual([item["version"] for item in result["changes"]],list(range(1,16)))

    def test_room_isolation_and_cursor_validation(self):
        self.post(self.change())
        other=self.client.post("/api/admin/boards",headers=self.admin,json={"title":"Inna",'owner_id':self.board_owner_id}).get_json()["board"]
        self.assertEqual(self.client.get("/api/admin/boards/"+other["id"],headers=self.admin).get_json()["changes"],[])
        for after in ["-1","nan","1.2","200001","1"*100,"１２"]:
            self.assertEqual(self.client.get(self.path+"?after="+after,headers=self.admin).status_code,400)
        reset=self.client.get(self.path+"?after=10",headers=self.admin).get_json()
        self.assertTrue(reset["reset"])
        self.assertEqual(len(reset["changes"]),1)
        self.assertEqual(self.client.get("/api/admin/boards/"+"a"*32,headers=self.admin).status_code,404)

    def test_objects_are_strictly_validated_and_bounded(self):
        for update in [{"type":"script"},{"color":"url(javascript:x)"},{"x":float("inf")},
                       {"points":[0,0,1]},{"points":[0,0]*1201},{"stroke":False},
                       {"type":"image","imageId":"a"*32,"width":20,"height":20},
                       {"type":"text","text":"","fontSize":24}]:
            with self.subTest(update=update):
                self.assertEqual(self.post(self.change({**self.value(),**update})).status_code,400)
        for value in [None, [], "text", {}, {**self.change(),"expected_version":True}]:
            self.assertEqual(self.client.post(self.path+"/objects",headers=self.admin,json=value).status_code,400)
        self.assertEqual(self.post(self.change({"type":"text","x":0,"y":0,"text":"<script>alert(1)</script>","color":"#202631","fontSize":24})).status_code,200)

    def test_presence_counts_distinct_clients_and_expires(self):
        for client_id in ["client-0001","client-0002","client-0001"]:
            self.assertEqual(self.client.post(self.path+"/presence",json={"client_id":client_id},headers=self.admin).status_code,200)
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["participants"],2)
        with sqlite3.connect(TEST_DB) as db:
            db.execute("UPDATE wb_presence SET last_seen=0")
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["participants"],0)

    def test_smooth_ink_preserves_points_and_pressure_through_sync_and_undo(self):
        value={**self.value(),"smooth":True,"pressure":True,"pressures":[.2,.9]}
        first=self.post(self.change(value)).get_json()["change"]
        self.assertEqual(first["object"],value)
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["changes"][0],first)
        deleted=self.post(self.change(None,first["id"],first["version"])).get_json()["change"]
        restored=self.post(self.change(value,first["id"],deleted["version"])).get_json()["change"]
        self.assertEqual(restored["object"],value)

    def test_all_geometric_tools_and_line_styles_round_trip(self):
        from whiteboard_storage import DIAGRAMS
        for index,shape in enumerate(sorted(DIAGRAMS)):
            value={"type":"diagram","shape":shape,"x":10,"y":20,"width":240,"height":180,
                   "color":"#702fa0","stroke":2,"lineStyle":["solid","dashed","dotted"][index%3]}
            response=self.post(self.change(value))
            self.assertEqual(response.status_code,200,response.get_json())
            saved=response.get_json()["change"]["object"]
            self.assertEqual(saved["shape"],shape)
            self.assertEqual(saved.get("lineStyle","solid"),'solid' if shape=='axes' else value["lineStyle"])
        self.assertEqual(len(self.client.get(self.path,headers=self.admin).get_json()["changes"]),len(DIAGRAMS))

    def test_formula_source_is_stored_not_client_supplied_svg(self):
        value={"type":"formula","x":0,"y":0,"width":220,"height":55,"fontSize":32,
               "color":"#202631","stroke":2,"tex":r"f(x)=\frac{x^2+1}{2}","svg":"<svg onload='alert(1)'/>"}
        response=self.post(self.change(value))
        self.assertEqual(response.status_code,200,response.get_json())
        saved=response.get_json()["change"]["object"]
        self.assertEqual(saved["tex"],value["tex"])
        self.assertNotIn("svg",saved)
        self.assertNotIn("svg",self.client.get(self.path,headers=self.admin).get_json()["changes"][0]["object"])

    def test_new_tool_payloads_reject_invalid_types_and_nonfinite_values(self):
        bad_ink=[{"smooth":"yes"},{"smooth":True,"pressure":"yes"},
                 {"smooth":True,"pressure":True,"pressures":[.5]},
                 {"smooth":True,"pressure":True,"pressures":[0,float("nan")]},
                 {"lineStyle":[]},{"type":[]}]
        for fields in bad_ink:
            self.assertEqual(self.post(self.change({**self.value(),**fields})).status_code,400,fields)
        common={"x":0,"y":0,"width":100,"height":100,"color":"#202631","stroke":2}
        for shape in ["unknown",[],None]:
            self.assertEqual(self.post(self.change({**common,"type":"diagram","shape":shape})).status_code,400)
        for fields in [{"tex":""},{"tex":"x"*1201},{"tex":[]},{"fontSize":float("inf")},{"width":0}]:
            value={**common,"type":"formula","tex":"x^2","fontSize":32,**fields}
            self.assertEqual(self.post(self.change(value)).status_code,400,fields)

    def test_legacy_strokes_still_have_the_original_payload(self):
        value=self.value()
        self.assertEqual(self.post(self.change(value)).get_json()["change"]["object"],value)

    def test_soft_pen_style_survives_saving_and_legacy_strokes_are_not_restyled(self):
        legacy={**self.value(),'smooth':True}
        soft={**legacy,'penStyle':'soft','pressure':True,'pressures':[.2,.8]}
        a=self.post(self.change(legacy)).get_json()['change']
        b=self.post(self.change(soft)).get_json()['change']
        snapshot={row['id']:row['object'] for row in self.client.get(self.path,headers=self.admin).get_json()['changes']}
        self.assertEqual(snapshot[a['id']],legacy);self.assertEqual(snapshot[b['id']],soft)
        for style in ['unknown',False,[],None]:
            with self.subTest(style=style):self.assertEqual(self.post(self.change({**soft,'penStyle':style})).status_code,400)

    def image(self, large=False):
        image=Image.effect_noise((256,256),100).convert("RGB") if large else Image.new("RGB",(8,6),"purple")
        data=io.BytesIO(); image.save(data,format="PNG"); return data.getvalue()

    def test_original_images_are_private_deduplicated_and_not_recoded(self):
        raw=self.image(large=True)
        self.assertGreater(len(raw),32*1024)
        response=self.client.post(self.path+"/images",data=raw,content_type="image/png",headers=self.admin)
        self.assertEqual(response.status_code,201,response.get_json())
        image=response.get_json()
        self.assertEqual((image["width"],image["height"]),(256,256))
        duplicate=self.client.post(self.path+"/images",data=raw,headers=self.admin).get_json()
        self.assertEqual(image,duplicate)
        path=self.path+"/images/"+image["image_id"]
        downloaded=self.client.get(path,headers=self.admin)
        self.assertEqual(downloaded.data,raw)
        self.assertEqual(downloaded.mimetype,"image/png")
        self.assertEqual(downloaded.headers["Cache-Control"],"private, no-cache")
        self.assertIn('Authorization',downloaded.vary)
        self.assertIn('X-Board-Access',downloaded.vary)
        etag=downloaded.headers['ETag']
        cached=self.client.get(path,headers={**self.admin,'If-None-Match':etag})
        self.assertEqual(cached.status_code,304)
        self.assertEqual(cached.data,b'')
        self.assertEqual(cached.headers['Cache-Control'],'private, no-cache')
        self.assertEqual(self.client.get(path,headers={'If-None-Match':etag}).status_code,401)
        self.assertEqual(self.client.get(path,headers={**self.student,'If-None-Match':etag}).status_code,403)
        self.assertEqual(self.post(self.change({"type":"image","x":0,"y":0,"width":256,"height":256,"imageId":image["image_id"]})).status_code,200)

    def test_invalid_and_oversized_images_are_rejected_without_raising_global_limits(self):
        for raw in [b"",b"<svg onload='alert(1)'></svg>",b"not an image",self.image()[:30]]:
            self.assertEqual(self.client.post(self.path+"/images",data=raw,headers=self.admin).status_code,400)
        self.assertEqual(self.client.post(self.path+"/images",data=b"x"*(4*1024*1024+1),headers=self.admin).status_code,413)
        self.assertEqual(app.config["MAX_CONTENT_LENGTH"],32*1024)
        with patch("whiteboard_storage.MAX_BOARD_IMAGE_BYTES",1):
            self.assertEqual(self.client.post(self.path+"/images",data=self.image(),headers=self.admin).status_code,413)

    def test_removing_an_image_reduces_active_board_size_without_erasing_the_original_or_breaking_undo(self):
        raw=self.image(large=True)
        image_id=self.client.post(self.path+'/images',data=raw,headers=self.admin).get_json()['image_id']
        value={'type':'image','imageId':image_id,'x':0,'y':0,'width':256,'height':256,'stroke':2,'color':'#202631'}
        saved=self.post(self.change(value)).get_json()['change']
        before=self.client.get(self.path,headers=self.admin).get_json()['board']
        deleted=self.post({'id':saved['id'],'op_id':secrets.token_hex(16),'expected_version':saved['version'],'object':None})
        self.assertEqual(deleted.status_code,200,deleted.get_json())
        after=self.client.get(self.path,headers=self.admin).get_json()['board']
        self.assertEqual(after['image_bytes'],0);self.assertEqual(after['retained_image_bytes'],len(raw));self.assertLess(after['total_bytes'],before['total_bytes'])
        self.assertEqual(after['stored_total_bytes'],after['total_bytes']+len(raw))
        from datetime import datetime
        from zoneinfo import ZoneInfo
        month=datetime.fromisoformat(after['created_at']).astimezone(ZoneInfo('Europe/Warsaw')).strftime('%Y-%m')
        listed=self.client.get('/api/boards/calendar?month='+month,headers=self.admin).get_json()['boards']
        calendar_board=next(board for board in listed if board['id']==after['id'])
        self.assertEqual(calendar_board['total_bytes'],after['total_bytes'])
        self.assertEqual(calendar_board['stored_total_bytes'],after['stored_total_bytes'])
        self.assertEqual(self.client.get(self.path+'/images/'+image_id,headers=self.admin).data,raw)
        summary=self.client.get('/api/admin/boards/storage?summary=1',headers=self.admin).get_json()['overview']
        self.assertEqual(summary['image_bytes'],0);self.assertEqual(summary['retained_image_bytes'],len(raw))
        restored=self.post({'id':saved['id'],'op_id':secrets.token_hex(16),'expected_version':deleted.get_json()['change']['version'],'object':value})
        self.assertEqual(restored.status_code,200,restored.get_json())
        current=self.client.get(self.path,headers=self.admin).get_json()['board']
        self.assertEqual(current['image_bytes'],len(raw));self.assertEqual(current['retained_image_bytes'],0)
        with app.app_context():init_auth_db();init_auth_db()
        self.assertEqual(self.client.get(self.path+'/images/'+image_id,headers=self.admin).data,raw)

    def test_one_of_two_objects_using_the_same_image_does_not_reduce_size_until_the_last_is_removed(self):
        raw=self.image();image_id=self.client.post(self.path+'/images',data=raw,headers=self.admin).get_json()['image_id']
        value={'type':'image','imageId':image_id,'x':0,'y':0,'width':8,'height':6,'stroke':2,'color':'#202631'}
        first=self.post(self.change(value)).get_json()['change'];second=self.post(self.change(value)).get_json()['change']
        for saved,expected in [(first,len(raw)),(second,0)]:
            self.assertEqual(self.post({'id':saved['id'],'op_id':secrets.token_hex(16),'expected_version':saved['version'],'object':None}).status_code,200)
            self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['board']['image_bytes'],expected)

    def test_reference_migration_updates_old_board_sizes_without_changing_or_deleting_data(self):
        raw=self.image();image_id=self.client.post(self.path+'/images',data=raw,headers=self.admin).get_json()['image_id']
        value={'type':'image','imageId':image_id,'x':0,'y':0,'width':8,'height':6,'stroke':2,'color':'#202631'}
        saved=self.post(self.change(value)).get_json()['change']
        self.post({'id':saved['id'],'op_id':secrets.token_hex(16),'expected_version':saved['version'],'object':None})
        with sqlite3.connect(TEST_DB) as db:
            db.execute('UPDATE wb_boards SET image_refs_ready=0 WHERE id=?',(self.board['id'],))
            db.execute('UPDATE wb_images SET is_deleted=0 WHERE board_id=?',(self.board['id'],))
        with app.app_context():init_auth_db();init_auth_db()
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['board']['image_bytes'],0)
        self.assertEqual(self.client.get(self.path+'/images/'+image_id,headers=self.admin).data,raw)

    def test_active_shared_images_are_counted_once_and_retained_storage_is_not_reported_as_freed(self):
        raw=self.image();own=self.own_board();changes=[]
        for route in [self.path,own]:
            image_id=self.client.post(route+'/images',data=raw,headers=self.admin).get_json()['image_id']
            value={'type':'image','imageId':image_id,'x':0,'y':0,'width':8,'height':6,'stroke':2,'color':'#202631'}
            changes.append(self.client.post(route+'/objects',json=self.change(value),headers=self.admin).get_json()['change'])
        for index,route in enumerate([self.path,own]):
            change=changes[index]
            self.client.post(route+'/objects',json={'id':change['id'],'op_id':secrets.token_hex(16),'expected_version':change['version'],'object':None},headers=self.admin)
            overview=self.client.get('/api/admin/boards/storage?summary=1',headers=self.admin).get_json()['overview']
            self.assertEqual(overview['image_bytes'],len(raw) if index==0 else 0)
            self.assertEqual(overview['retained_image_bytes'],0 if index==0 else len(raw))
            self.assertEqual(overview['stored_total_bytes'],overview['drawing_bytes']+len(raw))

    def test_identical_images_across_boards_share_bytes_but_not_access_or_quotas(self):
        raw=self.image(large=True)
        first=self.client.post(self.path+'/images',data=raw,content_type='image/png',headers=self.admin).get_json()
        own=self.own_board()
        self.assertEqual(self.client.get(own+'/images/'+first['image_id'],headers=self.student).status_code,404)
        second=self.client.post(own+'/images',data=raw,content_type='image/png',headers=self.student).get_json()
        self.assertEqual(first['image_id'],second['image_id'])
        self.assertEqual(self.client.get(own+'/images/'+second['image_id'],headers=self.student).data,raw)
        self.assertEqual(self.client.get('/api/boards/'+self.board['id']+'/images/'+first['image_id'],headers=self.student).status_code,403)
        with sqlite3.connect(TEST_DB) as db:
            self.assertEqual(db.execute('SELECT COUNT(*),SUM(size) FROM wb_image_blobs').fetchone(),(1,len(raw)))
            self.assertEqual(db.execute('SELECT COUNT(*),SUM(length(data)),SUM(size) FROM wb_images').fetchone(),(2,0,len(raw)*2))

    def test_legacy_image_migration_preserves_original_bytes(self):
        raw=self.image()
        with sqlite3.connect(TEST_DB) as db:
            db.execute('INSERT INTO wb_images(board_id,id,mime,data,size) VALUES(?,?,?,?,?)',
                       (self.board['id'],'legacy-image-001','image/png',raw,len(raw)))
        with app.app_context():
            init_auth_db();init_auth_db()
        self.assertEqual(self.client.get(self.path+'/images/legacy-image-001',headers=self.admin).data,raw)
        with sqlite3.connect(TEST_DB) as db:
            self.assertEqual(db.execute('SELECT SUM(length(data)) FROM wb_images').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT COUNT(*),SUM(size) FROM wb_image_blobs').fetchone(),(1,len(raw)))

    def test_shared_original_is_removed_only_after_its_last_board_reference_is_deleted(self):
        raw=self.image();own=self.own_board()
        first=self.client.post(self.path+'/images',data=raw,content_type='image/png',headers=self.admin).get_json()
        self.client.post(own+'/images',data=raw,content_type='image/png',headers=self.student)
        with sqlite3.connect(TEST_DB) as db:
            db.execute('DELETE FROM wb_images WHERE board_id=?',(self.board['id'],))
            self.assertEqual(db.execute('SELECT COUNT(*) FROM wb_image_blobs').fetchone()[0],1)
        self.assertEqual(self.client.get(own+'/images/'+first['image_id'],headers=self.student).data,raw)
        with sqlite3.connect(TEST_DB) as db:
            db.execute('DELETE FROM wb_images WHERE board_id=?',(own.split('/')[-1],))
            self.assertEqual(db.execute('SELECT COUNT(*) FROM wb_image_blobs').fetchone()[0],0)

    def test_graph_stores_formula_and_scale_without_sampled_plot_data(self):
        value={'type':'diagram','shape':'axes','x':28,'y':56,'width':448,'height':392,'color':'#202631','stroke':2,
               'expression':'(x+1)^2-4','xStep':0.5,'yStep':1,'curvePoints':[1,2,3,4]}
        result=self.post(self.change(value))
        self.assertEqual(result.status_code,200,result.get_json())
        saved=result.get_json()['change']['object']
        self.assertEqual(saved['expression'],'(x+1)^2-4');self.assertNotIn('curvePoints',saved)
        self.assertLess(len(json.dumps(saved).encode()),250)
        for expression in ['<script>alert(1)</script>','import("x")','x'*201,{'x':1},'a*x+1']:
            self.assertEqual(self.post(self.change({**value,'expression':expression})).status_code,400)

    def test_named_functions_preserve_references_and_reject_ambiguous_or_cyclic_definitions(self):
        base={'type':'diagram','shape':'axes','x':28,'y':56,'width':448,'height':392,'color':'#202631','stroke':2}
        first=self.post(self.change({**base,'functionName':'f','expression':'x^2-4'})).get_json()['change']
        second=self.post(self.change({**base,'functionName':'g','expression':'-f(x)'}))
        self.assertEqual(second.status_code,200)
        self.assertEqual(second.get_json()['change']['object']['expression'],'-f(x)')
        self.assertEqual(self.post(self.change({**base,'functionName':'g','expression':'x+1'})).status_code,409)
        self.assertEqual(self.post(self.change({**base,'functionName':'f','expression':'g(x)'},first['id'],first['version'])).status_code,400)
        self.assertEqual(self.post(self.change({**base,'functionName':'h','expression':'j(x)'})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'functionName':'h','expression':'x+1'},first['id'],first['version'])).status_code,400)
        self.assertEqual(self.post(self.change({**base,'functionName':'f','expression':'2*x+1'},first['id'],first['version'])).status_code,200)

    def test_chemical_templates_preserve_compact_metadata_and_reject_invalid_chain_lengths(self):
        shapes=['chem-benzene','chem-aromatic','chem-toluene','chem-ethylbenzene','chem-styrene','chem-naphthalene','chem-chain','chem-alkene','chem-alkyne','chem-branched','chem-cyclopentane','chem-cyclohexane',
                'chem-test-tube','chem-beaker','chem-erlenmeyer','chem-round-flask','chem-volumetric-flask','chem-cylinder','chem-burette','chem-pipette','chem-funnel']
        for shape in shapes:
            value={'type':'diagram','shape':shape,'width':224,'height':168,'x':30,'y':60,'color':'#202631','stroke':2}
            if shape in {'chem-chain','chem-alkene','chem-alkyne','chem-branched'}:value['carbons']=8
            saved=self.post(self.change(value));self.assertEqual(saved.status_code,200)
            change=saved.get_json()['change'];self.assertEqual(change['object'],value)
            snapshot=self.client.get(self.path,headers=self.admin).get_json();self.assertIn(change,snapshot['changes'])
        base={'type':'diagram','shape':'chem-chain','width':224,'height':168,'x':30,'y':60,'color':'#202631','stroke':2}
        for count in [None,True,False,0,1,13,2.5,'6',[],{}]:
            with self.subTest(count=count):self.assertEqual(self.post(self.change({**base,'carbons':count})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'shape':'chem-branched','carbons':2})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'shape':'chem-benzene','carbons':6})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'shape':'chem-unknown'})).status_code,400)
        self.assertEqual(self.post(self.change(base)).get_json()['change']['object']['carbons'],6)
        path=self.own_board()
        response=self.client.post(path+'/objects',headers=self.student,json=self.change({**base,'shape':'chem-benzene'}));self.assertEqual(response.status_code,200)

    def test_isotope_notation_is_saved_as_latex_without_uploading_an_image(self):
        path=self.own_board()
        for tex in [r'{}^{14}_{\phantom{0}6}\mathrm{C}',r'{}^{235}_{\phantom{0}92}\mathrm{U}']:
            value={'type':'formula','tex':tex,'fontSize':32,'width':80,'height':48,'x':30,'y':60,'color':'#202631','stroke':2}
            response=self.client.post(path+'/objects',headers=self.student,json=self.change(value))
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.get_json()['change']['object'],value)
            snapshot=self.client.get(path,headers=self.admin).get_json()
            self.assertIn(response.get_json()['change'],snapshot['changes'])
            self.assertEqual(snapshot['board']['image_bytes'],0)

    def test_vectors_preserve_names_and_optional_coordinates_and_reject_invalid_annotations(self):
        base={'type':'arrow','x':500,'y':500,'points':[0,0,280,0],'color':'#202631','stroke':2,'vectorName':'v_1'}
        saved=self.post(self.change({**base,'vectorCoordinates':['-1,5','2/3']}))
        self.assertEqual(saved.status_code,200);value=saved.get_json()['change']['object']
        self.assertEqual(value,{**base,'vectorCoordinates':['-1.5','2/3']})
        snapshot=self.client.get(self.path,headers=self.admin).get_json()
        self.assertIn(saved.get_json()['change'],snapshot['changes'])
        from whiteboard_storage import object_bounds
        self.assertLess(object_bounds(value)[1],500)
        for name in ['',True,None,'<script>','v^{2}','x'*9,'v_123']:
            self.assertEqual(self.post(self.change({**base,'vectorName':name})).status_code,400)
        for coords in [None,True,[],['1'],['1','2','3'],[1,2],['','2'],['1/0','2'],['1000001','0'],['x','2'],['1'*25,'2']]:
            self.assertEqual(self.post(self.change({**base,'vectorCoordinates':coords})).status_code,400)
        plain={k:v for k,v in base.items() if k!='vectorName'}
        self.assertEqual(self.post(self.change({**plain,'vectorCoordinates':['1','2']})).status_code,400)
        self.assertNotIn('vectorCoordinates',self.post(self.change(base)).get_json()['change']['object'])

    def test_sector_angle_and_optional_annotation_are_validated_and_saved(self):
        base={'type':'diagram','shape':'sector','x':500,'y':500,'width':280,'height':280,'color':'#202631','stroke':2}
        for angle in [1,60,90.5,180,270,359]:
            response=self.post(self.change({**base,'sectorAngle':angle,'showAngle':True}))
            self.assertEqual(response.status_code,200);self.assertEqual(response.get_json()['change']['object'],{**base,'sectorAngle':angle,'showAngle':True})
        self.assertEqual(self.post(self.change(base)).get_json()['change']['object']['sectorAngle'],90)
        for angle in [0,-1,360,True,None,'90',float('inf')]:self.assertEqual(self.post(self.change({**base,'sectorAngle':angle})).status_code,400)
        for show in [0,1,'true',None]:self.assertEqual(self.post(self.change({**base,'showAngle':show})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'shape':'triangle','showAngle':True})).status_code,400)
        rotated=self.post(self.change({**base,'sectorAngle':120,'sectorStart':45}));self.assertEqual(rotated.status_code,200);self.assertEqual(rotated.get_json()['change']['object']['sectorStart'],45)
        for start in [-1,361,True,'90',None]:self.assertEqual(self.post(self.change({**base,'sectorStart':start})).status_code,400)

    def test_new_diagram_options_and_thin_axes_are_preserved_and_validated(self):
        base={'type':'diagram','x':0,'y':0,'width':448,'height':280,'color':'#202631','stroke':12,'lineStyle':'dashed'}
        graph=self.post(self.change({**base,'shape':'axes','expression':'sin(x)','functionName':'f','xUnit':'pi','xStep':.25,'yStep':.5}))
        self.assertEqual(graph.status_code,200)
        saved=graph.get_json()['change']['object'];self.assertEqual(saved['stroke'],12);self.assertEqual(saved['xUnit'],'pi');self.assertNotIn('lineStyle',saved)
        for shape in ['cylinder','cone','sphere']:
            response=self.post(self.change({**base,'shape':shape,'dimensions':True}))
            self.assertEqual(response.status_code,200);self.assertIs(response.get_json()['change']['object']['dimensions'],True)
        self.assertEqual(self.post(self.change({**base,'shape':'plane'})).status_code,200)
        for update in [{'shape':'plane','dimensions':True},{'shape':'sphere','dimensions':'yes'},{'shape':'axes','xUnit':'bad'}]:
            self.assertEqual(self.post(self.change({**base,**update})).status_code,400)

    def test_limits_and_titles(self):
        for title in ["", "   ", "x"*501, None, 12]:
            self.assertEqual(self.client.post("/api/admin/boards",json={"title":title,'owner_id':self.board_owner_id},headers=self.admin).status_code,400)
        with patch("whiteboard_storage.MAX_OBJECTS",1):
            self.assertEqual(self.post(self.change()).status_code,200)
            self.assertEqual(self.post(self.change()).status_code,409)
        for _ in range(99):
            self.assertEqual(self.client.post("/api/admin/boards",json={"title":"Inna",'owner_id':self.board_owner_id},headers=self.admin).status_code,201)
        self.assertEqual(self.client.post("/api/admin/boards",json={"title":"Limit",'owner_id':self.board_owner_id},headers=self.admin).status_code,409)

    def test_strokes_are_compressed_at_rest_and_incremental_reads_stay_identical(self):
        from whiteboard_codec import MAGIC, decode_block
        first = self.post(self.change()).get_json()["change"]
        second = self.post(self.change({**self.value(), "x": -12.25})).get_json()["change"]
        with sqlite3.connect(TEST_DB) as db:
            chunks = db.execute("SELECT payload,size FROM wb_chunks WHERE board_id=?", (self.board["id"],)).fetchall()
            self.assertEqual(db.execute("SELECT COUNT(*) FROM wb_objects WHERE board_id=?", (self.board["id"],)).fetchone()[0], 0)
            self.assertTrue(all(bytes(row[0]).startswith(MAGIC) and len(row[0]) == row[1] for row in chunks))
            self.assertEqual(sum(len(decode_block(row[0])) for row in chunks), 2)
        data = self.client.get(self.path+"?after=1",headers=self.admin).get_json()
        self.assertEqual(data["changes"], [second])
        self.assertEqual(data["board"]["object_count"], 2)
        self.assertEqual(data["board"]["storage_bytes"], sum(row[1] for row in chunks))
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["changes"], [first, second])

    def test_older_blocks_remain_readable_and_upgrade_only_when_edited(self):
        from whiteboard_codec import decode_block, encode_block, MAGIC
        from whiteboard_storage import object_bucket
        first = self.post(self.change()).get_json()["change"]
        bucket = object_bucket(first["id"])
        for version in [1,2]:
            with self.subTest(version=version):
                with sqlite3.connect(TEST_DB) as db:
                    raw = db.execute("SELECT payload FROM wb_chunks WHERE board_id=? AND bucket=?", (self.board["id"],bucket)).fetchone()[0]
                    legacy = encode_block(decode_block(raw),version=version)
                    db.execute("UPDATE wb_chunks SET payload=?,size=? WHERE board_id=? AND bucket=?", (legacy,len(legacy),self.board["id"],bucket))
                    db.execute("UPDATE wb_boards SET storage_bytes=? WHERE id=?", (len(legacy),self.board["id"]))
                self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["changes"],[first])
                with sqlite3.connect(TEST_DB) as db:
                    self.assertEqual(bytes(db.execute("SELECT payload FROM wb_chunks WHERE board_id=? AND bucket=?",(self.board['id'],bucket)).fetchone()[0]),legacy)
                changed=self.post(self.change({**self.value(),"x":23.15+version},first["id"],first["version"]))
                self.assertEqual(changed.status_code,200)
                next_change=changed.get_json()['change']
                self.assertEqual(next_change['order'],first['order'])
                self.assertEqual(next_change['object']['points'],first['object']['points'])
                first=next_change
                with sqlite3.connect(TEST_DB) as db:
                    raw,size = db.execute("SELECT payload,size FROM wb_chunks WHERE board_id=? AND bucket=?", (self.board["id"],bucket)).fetchone()
                    self.assertTrue(bytes(raw).startswith(MAGIC));self.assertEqual(size,len(raw))
                    total=db.execute('SELECT storage_bytes FROM wb_boards WHERE id=?',(self.board['id'],)).fetchone()[0]
                    self.assertEqual(total,size)
                snapshot=self.client.get(self.path,headers=self.admin).get_json()
                self.assertEqual(snapshot['changes'],[first]);self.assertEqual(snapshot['board']['storage_bytes'],total)

    def test_legacy_database_migrates_once_without_changing_ids_versions_or_images(self):
        object_id, op_id = "legacy-object-0001", "legacy-operation-0001"
        with sqlite3.connect(TEST_DB) as db:
            db.execute("UPDATE wb_boards SET storage_format=0,revision=12 WHERE id=?", (self.board["id"],))
            db.execute("INSERT INTO wb_objects VALUES(?,?,?,?,?,?,?)",
                       (self.board["id"], object_id, json.dumps(self.value()), 12, 0, op_id, 3))
        with app.app_context():
            init_auth_db()
            init_auth_db()
        expected = {"id":object_id,"version":12,"order":3,"deleted":False,"object":self.value()}
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()["changes"], [expected])
        self.assertEqual(self.post(self.change(object_id=object_id,op_id=op_id,expected=0)).get_json()["change"], expected)
        edited=self.post(self.change({**self.value(),"x":10},object_id,12)).get_json()["change"]
        self.assertEqual((edited["order"],edited["version"]),(3,13))

    def test_packed_size_limit_rolls_back_and_deletion_still_frees_space(self):
        first = self.post(self.change()).get_json()["change"]
        before = self.client.get(self.path,headers=self.admin).get_json()
        with patch("whiteboard_storage.MAX_BOARD_DATA_BYTES",1):
            rejected=self.post(self.change())
            self.assertEqual(rejected.status_code,409)
            self.assertIn("5 MB",rejected.get_json()["error"])
            after=self.client.get(self.path,headers=self.admin).get_json()['board']
            for item in [after,before['board']]:item['lesson_clock'].pop('at',None)
            self.assertEqual(after,before['board'])
            self.assertEqual(self.post(self.change(None,first["id"],first["version"])).status_code,200)

    def test_clients_writing_the_same_compressed_block_do_not_lose_strokes(self):
        with patch("whiteboard_storage.object_bucket",return_value=0):
            def add(_index):
                with app.test_client() as client:
                    return client.post(self.path+"/objects",headers=self.admin,json=self.change()).status_code
            with ThreadPoolExecutor(max_workers=5) as pool:
                self.assertEqual(list(pool.map(add,range(30))),[200]*30)
        result=self.client.get(self.path,headers=self.admin).get_json()
        self.assertEqual(result["board"]["object_count"],30)
        self.assertEqual(len(result["changes"]),30)

    def own_board(self):
        response=self.client.post('/api/boards',json={'title':'Moja tablica'},headers=self.student)
        self.assertEqual(response.status_code,201,response.get_json())
        item=response.get_json()['board']
        self.assertEqual(item['owner_id'],self.student_id)
        return '/api/boards/'+item['id']

    def test_lesson_stopwatch_starts_on_owner_presence_and_survives_reloading_and_reconnecting(self):
        path=self.own_board()
        before=self.client.post(path+'/presence',headers=self.admin,json={'client_id':'teacher-timer-001'})
        self.assertEqual(before.status_code,200);self.assertIsNone(before.get_json()['lesson_started_at'])
        first=self.client.post(path+'/presence',headers=self.student,json={'client_id':'student-timer-001'})
        self.assertEqual(first.status_code,200);started=first.get_json()['lesson_started_at'];self.assertTrue(started)
        second=self.client.post(path+'/presence',headers=self.student,json={'client_id':'student-timer-002'})
        self.assertEqual(second.get_json()['lesson_started_at'],started)
        with app.app_context():init_auth_db()
        self.assertEqual(self.client.get(path,headers=self.admin).get_json()['board']['lesson_started_at'],started)
        self.assertEqual(self.client.get(path+'/info',headers=self.student).get_json()['board']['lesson_started_at'],started)

    def test_live_ink_and_cursor_are_shared_before_saving_without_database_growth(self):
        path=self.own_board()
        frame={"client_id":"teacher-live-001","sequence":1,"pointer":{"x":21.25,"y":40,"tool":"pen","color":"#202631","drawing":True},
               "draft":{"id":"live-stroke-001","object":self.value(),"complete":False},
               "view":{"x":-10,"y":-20,"width":800,"height":600},"name":"spoofed","role":"student"}
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.admin).status_code,200)
        response=self.client.post(path+'/live',json={"client_id":"student-live-001","sequence":1},headers=self.student)
        self.assertEqual(response.status_code,200)
        peer=response.get_json()['frames'][0]
        self.assertEqual((peer['name'],peer['role']),('Admin','admin'))
        self.assertTrue(peer['pointer']['drawing']);self.assertEqual(peer['draft']['object'],self.value())
        self.assertEqual(peer['view']['width'],800)
        saved=self.client.get(path,headers=self.student).get_json()
        self.assertEqual(saved['changes'],[]);self.assertEqual(saved['board']['storage_bytes'],0)
        self.assertEqual(saved['board']['revision'],0)

    def test_live_text_is_teacher_only_bounded_and_never_saved_per_keystroke(self):
        path=self.own_board()
        preview={'id':'live-text-001','source_id':None,'base_version':0,'object':{'type':'text','x':30,'y':60,'fontSize':24,'color':'#202631','stroke':2,'text':'Pierwsze słowo'}}
        frame={'client_id':'teacher-text-001','sequence':1,'text':preview}
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.student).status_code,403)
        for i,text in enumerate(['Pierwsze słowo','Dalszy tekst <script>','']):
            preview['object']['text']=text
            self.assertEqual(self.client.post(path+'/live',json={**frame,'sequence':i+1},headers=self.admin).status_code,200)
            peer=self.client.post(path+'/live',json={'client_id':'student-text-001','sequence':i+1},headers=self.student).get_json()['frames'][0]
            self.assertEqual(peer['text'],preview)
        saved=self.client.get(path,headers=self.admin).get_json();self.assertEqual(saved['changes'],[]);self.assertEqual(saved['board']['storage_bytes'],0);self.assertEqual(saved['board']['revision'],0)
        self.client.post(path+'/live',json={**frame,'sequence':4,'text':None},headers=self.admin)
        self.assertIsNone(self.client.post(path+'/live',json={'client_id':'student-text-001','sequence':4},headers=self.student).get_json()['frames'][0]['text'])
        for invalid in [[],{**preview,'base_version':True},{**preview,'source_id':'source-text-001'},{**preview,'object':{**preview['object'],'text':'x'*2001}},{**preview,'object':{**preview['object'],'type':'image'}}]:
            with self.subTest(invalid=invalid):self.assertEqual(self.client.post(path+'/live',json={**frame,'text':invalid},headers=self.admin).status_code,400)

    def test_mathematical_text_roundtrips_with_its_editor_mode_and_remains_bounded(self):
        value={'type':'formula','textMode':True,'tex':r'\begin{gathered}\frac{1}{2}+x^{12}\\y=\sqrt{x}\end{gathered}',
               'x':200,'y':300,'width':240,'height':100,'fontSize':24,'color':'#202631','stroke':2}
        response=self.post(self.change(value));self.assertEqual(response.status_code,200,response.get_json())
        saved=self.client.get(self.path,headers=self.admin).get_json()['changes'][0]
        self.assertEqual(saved['object'],value)
        with app.app_context():init_auth_db()
        self.assertEqual(self.client.get(self.path,headers=self.admin).get_json()['changes'][0]['object'],value)
        self.assertEqual(self.post(self.change({**value,'tex':'x'*2000})).status_code,200)
        for invalid in [{**value,'tex':'x'*4001},{**value,'textMode':'true'},{**value,'textMode':1},{**value,'textMode':False,'tex':'x'*1201}]:
            self.assertEqual(self.post(self.change(invalid)).status_code,400)

    def test_formatted_live_text_is_teacher_only_ephemeral_and_uses_the_same_validated_tex(self):
        path=self.own_board()
        value={'type':'formula','textMode':True,'tex':r'\frac{1}{2}+x^2','x':30,'y':60,'width':100,'height':50,'fontSize':24,'color':'#202631','stroke':2}
        preview={'id':'math-text-001','source_id':None,'base_version':0,'object':value}
        frame={'client_id':'teacher-math-001','sequence':1,'text':preview}
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.student).status_code,403)
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.admin).status_code,200)
        peer=self.client.post(path+'/live',json={'client_id':'student-math-001','sequence':1},headers=self.student).get_json()['frames'][0]
        self.assertEqual(peer['text'],preview)
        empty={**frame,'sequence':2,'text':{**preview,'object':{**value,'tex':''}}}
        self.assertEqual(self.client.post(path+'/live',json=empty,headers=self.admin).status_code,200)
        peer=self.client.post(path+'/live',json={'client_id':'student-math-001','sequence':2},headers=self.student).get_json()['frames'][0]
        self.assertEqual(peer['text']['object']['tex'],'')
        saved=self.client.get(path,headers=self.admin).get_json();self.assertEqual(saved['changes'],[]);self.assertEqual(saved['board']['revision'],0)
        for invalid in [{**value,'textMode':False},{**value,'width':-1},{**value,'tex':'x'*4001}]:
            self.assertEqual(self.client.post(path+'/live',json={**frame,'sequence':2,'text':{**preview,'object':invalid}},headers=self.admin).status_code,400)

    def test_dense_live_ink_preserves_pressure_without_persisting_preview_data(self):
        path=self.own_board()
        value={**self.value(),'smooth':True,'pressure':True,'points':[coordinate for i in range(512) for coordinate in (i,i%31)],
               'pressures':[round(.2+i/1024,2) for i in range(512)]}
        frame={'client_id':'dense-teacher-001','sequence':1,'draft':{'id':'dense-stroke-001','object':value,'complete':False}}
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.admin).status_code,200)
        response=self.client.post(path+'/live',json={'client_id':'dense-student-001','sequence':1},headers=self.student)
        self.assertEqual(response.get_json()['frames'][0]['draft']['object'],value)
        saved=self.client.get(path,headers=self.student).get_json()
        self.assertEqual(saved['changes'],[]);self.assertEqual(saved['board']['storage_bytes'],0)
        self.assertEqual(saved['board']['revision'],0)

    def test_compact_live_frames_omit_acknowledged_payload_without_changing_legacy_responses(self):
        path=self.own_board()
        value={**self.value(),'smooth':True,'pressure':True,'points':[v for i in range(512) for v in (i,i%31)],'pressures':[.5]*512}
        sender={'client_id':'compact-teacher-001','sequence':1,'pointer':{'x':1,'y':2,'tool':'pen','color':'#202631'},
                'draft':{'id':'compact-stroke-001','object':value,'complete':True},'view':{'x':0,'y':0,'width':500,'height':300}}
        self.client.post(path+'/live',json=sender,headers=self.admin)
        reader={'client_id':'compact-student-001','sequence':1,'protocol':2}
        full=self.client.post(path+'/live',json=reader,headers=self.student).get_json()
        frame=full['frames'][0];self.assertEqual(full['protocol'],2)
        packed=frame['draft']['object'];coordinates=[]
        for i,delta in enumerate(packed['pointsDelta']):coordinates.append(delta+(coordinates[i-2] if i>=2 else 0))
        self.assertEqual([v/100 for v in coordinates],value['points']);self.assertEqual([v/100 for v in packed['pressureInts']],value['pressures'])
        known={frame['client_id']:{'token':frame['token'],**frame['parts']}}
        compact=self.client.post(path+'/live',json={**reader,'known':known},headers=self.student)
        self.assertTrue(compact.get_json()['frames'][0]['unchanged'])
        self.assertNotIn('draft',compact.get_json()['frames'][0]);self.assertLess(len(compact.data),len(json.dumps(full))*.1)
        self.client.post(path+'/live',json={**sender,'sequence':2,'pointer':{**sender['pointer'],'x':99}},headers=self.admin)
        moving=self.client.post(path+'/live',json={**reader,'known':known},headers=self.student).get_json()['frames'][0]
        self.assertTrue(moving['partial']);self.assertEqual(moving['pointer']['x'],99);self.assertNotIn('draft',moving)
        self.assertNotEqual(moving['token'],frame['token']);self.assertEqual(moving['parts']['draft'],frame['parts']['draft'])
        legacy=self.client.post(path+'/live',json={'client_id':'compact-legacy-001','sequence':1},headers=self.student).get_json()
        self.assertNotIn('protocol',legacy);teacher=next(f for f in legacy['frames'] if f['client_id']==sender['client_id'])
        self.assertEqual(teacher['draft']['object'],value);self.assertNotIn('parts',teacher)

    def test_compact_live_expiration_and_server_resets_cannot_resurrect_stale_events(self):
        from whiteboard_live import forget
        path=self.own_board();key=path.rsplit('/',1)[1]
        sender={'client_id':'compact-teacher-001','sequence':1,'laser':{'id':'laser-event-001','sequence':1,'points':[0,0,1,1],'ages':[20,0]},
                'summon':{'id':'summon-event-001','x':1,'y':2,'targets':['compact-student-001'],'revision':0}}
        reader={'client_id':'compact-student-001','sequence':1,'protocol':2}
        with patch('whiteboard_live.time.monotonic',return_value=100):
            self.client.post(path+'/live',json=sender,headers=self.admin)
            frame=self.client.post(path+'/live',json=reader,headers=self.student).get_json()['frames'][0]
        known={frame['client_id']:{'token':frame['token'],**frame['parts']}}
        with patch('whiteboard_live.time.monotonic',return_value=106):
            expired=self.client.post(path+'/live',json={**reader,'known':known},headers=self.student).get_json()['frames'][0]
            self.assertTrue(expired['unchanged']);self.assertIsNone(expired['laser']);self.assertIsNone(expired['summon'])
            forget(key);self.client.post(path+'/live',json=sender,headers=self.admin)
            renewed=self.client.post(path+'/live',json={**reader,'known':known},headers=self.student).get_json()['frames'][0]
            self.assertNotEqual(renewed['token'],frame['token']);self.assertNotIn('partial',renewed);self.assertEqual(renewed['summon'],sender['summon'])
        with patch('whiteboard_live.time.monotonic',return_value=120):
            self.assertEqual(self.client.post(path+'/live',json={**reader,'known':known},headers=self.student).get_json()['frames'],[])

    def test_compact_acknowledgements_are_bounded_and_do_not_bypass_board_access(self):
        path=self.own_board();reader={'client_id':'compact-student-001','sequence':1,'protocol':2}
        for known in [[],{'invalid':'a'*16},{'valid-client-001':{'token':True}},
                      {'valid-client-001':{'token':'a'*16,'unknown':'b'*16}},
                      {f'valid-client-{i:03}':{'token':'a'*16} for i in range(13) }]:
            with self.subTest(known=known):self.assertEqual(self.client.post(path+'/live',json={**reader,'known':known},headers=self.student).status_code,400)
        self.assertEqual(self.client.post(self.path+'/live',json=reader,headers=self.student).status_code,403)

    def test_image_validator_changes_when_archival_compression_replaces_content_under_the_same_image_id(self):
        raw=self.image();image_id=self.client.post(self.path+'/images',data=raw,headers=self.admin).get_json()['image_id']
        target=self.path+'/images/'+image_id;before=self.client.get(target,headers=self.admin);replacement=self.image(large=True)
        with app.app_context():
            from auth_storage import execute,get_db
            execute('UPDATE wb_images SET blob_id=NULL,data=?,size=? WHERE board_id=? AND id=?',(replacement,len(replacement),self.board['id'],image_id));get_db().commit()
        after=self.client.get(target,headers={**self.admin,'If-None-Match':before.headers['ETag']})
        self.assertEqual(after.status_code,200);self.assertEqual(after.data,replacement);self.assertNotEqual(after.headers['ETag'],before.headers['ETag'])

    def test_live_frames_are_private_bounded_and_student_cannot_control_teacher_view(self):
        payload={"client_id":"student-live-001","sequence":1}
        self.assertEqual(self.client.post(self.path+'/live',json=payload).status_code,401)
        self.assertEqual(self.client.post('/api/boards/'+self.board['id']+'/live',json=payload,headers=self.student).status_code,403)
        path=self.own_board()
        invalid=[{**payload,'view':{'x':0,'y':0,'width':200,'height':200}},
                 {**payload,'sequence':True},{**payload,'pointer':{'x':float('inf'),'y':0,'tool':'pen','color':'#202631'}},
                 {**payload,'draft':{'id':'draft-invalid','object':{**self.value(),'points':123}}},
                 {**payload,'draft':{'id':'draft-invalid','object':{**self.value(),'points':[0,1]*513}}}]
        for item in invalid:
            with self.subTest(item=item):
                self.assertIn(self.client.post(path+'/live',json=item,headers=self.student).status_code,[400,403])
        with patch('whiteboard_live.MAX_CLIENTS',1):
            self.assertEqual(self.client.post(path+'/live',json=payload,headers=self.student).status_code,200)
            self.assertEqual(self.client.post(path+'/live',json={**payload,'client_id':'another-client-001'},headers=self.admin).status_code,429)

    def test_summons_are_teacher_only_targeted_and_do_not_grow_saved_boards(self):
        path=self.own_board()
        command={'id':'summon-event-001','x':100.5,'y':900,'targets':['student-summon-001'],'revision':0}
        frame={'client_id':'teacher-summon-001','sequence':1,'summon':command}
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.student).status_code,403)
        self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.admin).status_code,200)
        peer=self.client.post(path+'/live',json={'client_id':'student-summon-001','sequence':1},headers=self.student).get_json()['frames'][0]
        self.assertEqual(peer['summon'],command)
        snapshot=self.client.get(path,headers=self.student).get_json()
        self.assertEqual(snapshot['changes'],[]);self.assertEqual(snapshot['board']['revision'],0);self.assertEqual(snapshot['board']['storage_bytes'],0)
        with app.app_context():
            from teaching import assign_student
            tutor=create_user('summon-tutor-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher')
            assign_student(self.student_id,tutor['id'])
            headers={'Authorization':'Bearer '+app_module.create_auth_token(tutor)}
        self.assertEqual(self.client.post(path+'/live',json={**frame,'client_id':'other-teacher-001'},headers=headers).status_code,200)

    def test_summon_validation_and_expiry_are_independent_of_pointer_updates(self):
        path=self.own_board();command={'id':'summon-event-001','x':100,'y':900,'targets':['student-summon-001'],'revision':0}
        frame={'client_id':'teacher-summon-001','sequence':1,'summon':command}
        for value in [True,{**command,'targets':[]},{**command,'targets':['target-001']*13},{**command,'targets':[123]},
                      {**command,'x':float('inf')},{**command,'revision':True},{**command,'revision':-1}]:
            with self.subTest(value=value):self.assertEqual(self.client.post(path+'/live',json={**frame,'summon':value},headers=self.admin).status_code,400)
        with patch('whiteboard_live.time.monotonic',return_value=100):self.client.post(path+'/live',json=frame,headers=self.admin)
        with patch('whiteboard_live.time.monotonic',return_value=104):
            self.client.post(path+'/live',json={**frame,'sequence':2,'pointer':{'x':1,'y':2,'tool':'pen','color':'#202631'}},headers=self.admin)
            peer=self.client.post(path+'/live',json={'client_id':'student-summon-001','sequence':1},headers=self.student).get_json()['frames'][0]
            self.assertEqual(peer['summon_age'],4000)
        with patch('whiteboard_live.time.monotonic',return_value=106):
            peer=self.client.post(path+'/live',json={'client_id':'student-summon-001','sequence':2},headers=self.student).get_json()['frames'][0]
            self.assertIsNone(peer['summon'])

    def test_laser_is_ephemeral_expires_without_activity_and_does_not_reset_when_cursor_moves(self):
        path=self.own_board()
        laser={'id':'laser-stroke-001','sequence':1,'points':[10,20,30,40],'ages':[50,0]}
        frame={'client_id':'laser-teacher-001','sequence':1,'laser':laser,'pointer':{'x':30,'y':40,'tool':'laser','color':'#dc2626'}}
        with patch('whiteboard_live.time.monotonic',return_value=100):
            self.assertEqual(self.client.post(path+'/live',json=frame,headers=self.admin).status_code,200)
            peer=self.client.post(path+'/live',json={'client_id':'laser-student-001','sequence':1},headers=self.student).get_json()['frames'][0]
            self.assertEqual(peer['laser'],laser);self.assertEqual(peer['laser_age'],0)
        with patch('whiteboard_live.time.monotonic',return_value=100.5):
            self.client.post(path+'/live',json={**frame,'sequence':2,'pointer':{**frame['pointer'],'x':55}},headers=self.admin)
        with patch('whiteboard_live.time.monotonic',return_value=101.1):
            peer=self.client.post(path+'/live',json={'client_id':'laser-student-001','sequence':2},headers=self.student).get_json()['frames'][0]
            self.assertIsNone(peer['laser'])
        snapshot=self.client.get(path,headers=self.admin).get_json()
        self.assertEqual(snapshot['changes'],[]);self.assertEqual(snapshot['board']['revision'],0)
        for value in [True,{'id':'laser-stroke-001','sequence':True,'points':[0,0],'ages':[0]},
                      {**laser,'points':[0,0]*97,'ages':[0]*97},{**laser,'points':[0,1,2]},
                      {**laser,'ages':[-1,0]},{**laser,'points':[float('nan'),0,1,1]}]:
            with self.subTest(value=value):self.assertEqual(self.client.post(path+'/live',json={**frame,'laser':value},headers=self.admin).status_code,400)

    def test_live_frames_ignore_old_sequences_and_expire_after_disconnect(self):
        path=self.own_board()
        payload={'client_id':'teacher-live-001','sequence':2,'pointer':{'x':22,'y':0,'tool':'pen','color':'#202631'}}
        with patch('whiteboard_live.time.monotonic',return_value=100):
            self.client.post(path+'/live',json=payload,headers=self.admin)
            self.client.post(path+'/live',json={**payload,'sequence':1,'pointer':{**payload['pointer'],'x':99}},headers=self.admin)
            peer=self.client.post(path+'/live',json={'client_id':'student-live-001','sequence':1},headers=self.student).get_json()['frames'][0]
            self.assertEqual(peer['pointer']['x'],22)
        with patch('whiteboard_live.time.monotonic',return_value=114):
            self.assertEqual(self.client.post(path+'/live',json={'client_id':'student-live-001','sequence':2},headers=self.student).get_json()['frames'],[])

    def test_live_requests_have_a_separate_limit_without_raising_existing_global_limits(self):
        with patch('app.enforce_rate_limit',return_value=None) as limiter:
            self.client.post(self.path+'/live',json={'client_id':'teacher-live-001','sequence':1},headers=self.admin)
            self.assertEqual(limiter.call_args.kwargs['scope'],'whiteboard-live')
            self.assertEqual(limiter.call_args.kwargs['limit'],1800)
            self.client.get(self.path,headers=self.admin)
            self.assertEqual(limiter.call_args.kwargs['scope'],'global')
            self.assertEqual(limiter.call_args.kwargs['limit'],300)

    def test_writing_has_its_own_bounded_budget_without_blocking_sync_or_other_pages(self):
        key='writing-budget-test'
        with patch.object(app_module,'RATE_LIMIT_ENABLED',True),patch('app.default_rate_limit_key',return_value=key):
            app_module._rate_limit_buckets.clear()
            try:
                for _ in range(1200):
                    with app.test_request_context(self.path+'/objects',method='POST'):
                        self.assertIsNone(app_module.apply_global_rate_limit())
                with app.test_request_context(self.path+'/move',method='POST'):
                    limited=app_module.apply_global_rate_limit();self.assertEqual(limited[1],429)
                    self.assertIn('Retry-After',limited[0].headers)
                for path,method in [(self.path,'GET'),('/api/health','GET'),(self.path+'/presence','POST')]:
                    with app.test_request_context(path,method=method):self.assertIsNone(app_module.apply_global_rate_limit())
                with patch('app.enforce_rate_limit',return_value=None) as limiter:
                    for suffix in ['/images','/objects-extra','/objects']:
                        with app.test_request_context(self.path+suffix,method='GET' if suffix=='/objects' else 'POST'):
                            app_module.apply_global_rate_limit();self.assertEqual(limiter.call_args.kwargs['scope'],'global')
            finally:app_module._rate_limit_buckets.clear()

    def test_student_collections_are_isolated_on_every_endpoint(self):
        own=self.own_board()
        with app.app_context():
            other=create_user('other-'+secrets.token_hex(4),'Inny uczeń','test-password')
            headers={'Authorization':'Bearer '+app_module.create_auth_token(other)}
        foreign=self.client.post('/api/boards',json={'title':'Cudza'},headers=headers).get_json()['board']
        self.assertEqual(len(self.client.get('/api/boards',headers=self.student).get_json()['boards']),1)
        for method,suffix,data in [('get','',None),('post','/objects',self.change()),('post','/presence',{'client_id':'client-1234'}),
                                   ('post','/images',None),('get','/images/'+'a'*32,None)]:
            response=getattr(self.client,method)('/api/boards/'+foreign['id']+suffix,headers=self.student,json=data)
            self.assertEqual(response.status_code,403,(method,suffix))
        self.assertEqual(self.client.get('/api/boards/'+self.board['id'],headers=self.student).status_code,403)
        self.assertEqual(self.client.post(own+'/objects',json=self.change(),headers=self.student).status_code,200)
        self.assertEqual(self.client.get(own,headers=self.admin).status_code,200)
        for suffix in ['/students','/lessons']:
            self.assertEqual(self.client.get('/api/boards'+suffix,headers=self.student).status_code,403)
        self.assertEqual(self.client.post('/api/boards',headers=self.student,json={'title':'Nie moja','owner_id':other['id']}).status_code,403)
        self.assertEqual(self.client.get('/api/boards?owner_id='+str(other['id']),headers=self.student).status_code,403)
        self.assertEqual(self.client.get('/api/boards/'+foreign['id']+'/info',headers=self.student).status_code,403)
        info=self.client.get(own+'/info',headers=self.student).get_json()
        self.assertEqual(set(info),{'board','previous_homework'});self.assertEqual(info['board']['owner_id'],self.student_id)
        self.assertIsNone(info['previous_homework'])

    def test_permanent_student_links_are_scoped_stable_and_revocable(self):
        own=self.own_board();route=f'/api/boards/students/{self.student_id}/access-link'
        first=self.client.post(route,json={},headers=self.admin)
        self.assertEqual(first.status_code,200)
        token=first.get_json()['token'];guest={'X-Board-Access':token}
        self.assertEqual(self.client.post(route,json={},headers=self.admin).get_json()['token'],token)
        with app.app_context():
            from auth_storage import execute
            row=execute('SELECT * FROM wb_student_links WHERE student_id=?',(self.student_id,)).fetchone()
            self.assertNotIn(token,(row['token_hash'],row['token_ciphertext']))
        info=self.client.get('/api/boards/access',headers=guest).get_json()['user']
        self.assertEqual(info['id'],self.student_id);self.assertEqual(info['role'],'student')
        self.assertEqual(len(self.client.get('/api/boards',headers=guest).get_json()['boards']),1)
        self.assertEqual(self.client.post(own+'/objects',headers=guest,json=self.change()).status_code,200)
        self.assertEqual(len(self.client.get(own,headers=self.student).get_json()['changes']),1)
        self.assertEqual(self.client.post('/api/boards',headers=guest,json={'title':'Nie wolno'}).status_code,403)
        self.assertEqual(self.client.get('/api/admin/students',headers=guest).status_code,401)
        self.assertFalse(self.client.get('/api/auth/me',headers=guest).get_json()['authenticated'])
        for suffix in ['', '/info', '/images/'+'a'*32]:
            self.assertEqual(self.client.get('/api/boards/'+self.board['id']+suffix,headers=guest).status_code,403)
        self.assertEqual(self.client.get('/api/boards?owner_id='+str(self.board_owner_id),headers=guest).status_code,403)
        second=self.client.post(route,json={'rotate':True},headers=self.admin).get_json()['token']
        self.assertNotEqual(first.get_json()['token'],second)
        self.assertEqual(self.client.get(own,headers=guest).status_code,403)
        self.assertEqual(self.client.get(own,headers={'X-Board-Access':second}).status_code,200)
        with app.app_context():
            from auth_storage import execute,get_db,db_bool
            execute('UPDATE users SET is_active=? WHERE id=?',(db_bool(False),self.student_id));get_db().commit()
        self.assertEqual(self.client.get(own,headers={'X-Board-Access':second}).status_code,403)

    def test_new_boards_require_an_existing_student_and_links_have_strict_boundaries(self):
        self.assertEqual(self.client.post('/api/boards',headers=self.admin,json={'title':'Bez ucznia'}).status_code,400)
        self.assertEqual(self.client.post('/api/boards',headers=self.admin,json={'title':'Nie istnieje','owner_id':999999999}).status_code,404)
        for token in ['', 'guess', 'x'*100, '../student']:
            self.assertEqual(self.client.get('/api/boards/access',headers={'X-Board-Access':token}).status_code,403)
        self.assertEqual(self.client.post(f'/api/boards/students/{self.student_id}/access-link',json={},headers=self.student).status_code,403)
        self.assertIn('X-Board-Access',self.client.options('/api/boards/access',headers={'Origin':'https://deltasigma.pl','Access-Control-Request-Headers':'X-Board-Access'}).headers['Access-Control-Allow-Headers'])

    def test_teacher_can_create_and_filter_boards_by_student_without_private_profile_data(self):
        own=self.own_board()
        result=self.client.post('/api/boards',headers=self.admin,json={'title':'Kolejna','owner_id':self.student_id})
        self.assertEqual(result.status_code,201)
        boards=self.client.get('/api/boards?owner_id='+str(self.student_id),headers=self.admin).get_json()['boards']
        self.assertEqual(len(boards),2)
        self.assertNotIn(self.board['id'],[board['id'] for board in boards])
        people=self.client.get('/api/boards/students',headers=self.admin).get_json()['students']
        self.assertTrue(any(person['id']==self.student_id for person in people))
        self.assertTrue(all(set(person)=={'id','display_name','level'} for person in people))
        self.assertEqual(self.client.post('/api/boards',headers=self.admin,json={'title':'Błąd','owner_id':True}).status_code,400)

    def test_named_participants_are_unique_users_not_tabs_and_expire(self):
        own=self.own_board()
        for headers,client in [(self.admin,'teacher-tab1'),(self.admin,'teacher-tab2'),(self.student,'student-tab')]:
            response=self.client.post(own+'/presence',headers=headers,json={'client_id':client})
            self.assertEqual(response.status_code,200)
        members=self.client.get(own,headers=self.student).get_json()['members']
        self.assertEqual(len(members),2)
        self.assertEqual({person['role'] for person in members},{'admin','student'})
        self.assertTrue(all(set(person)=={'id','name','role'} for person in members))
        with sqlite3.connect(TEST_DB) as db:db.execute('UPDATE wb_presence SET last_seen=0')
        self.assertEqual(self.client.get(own,headers=self.student).get_json()['members'],[])

    def test_shared_calculator_and_graph_scale_are_validated_and_synchronized(self):
        own=self.own_board()
        value={'type':'calculator','x':0,'y':0,'width':248,'height':362,'color':'#202631','expression':'(2+3)^2','result':'25'}
        response=self.client.post(own+'/objects',headers=self.student,json=self.change(value))
        self.assertEqual(response.status_code,200,response.get_json())
        saved=self.client.get(own,headers=self.admin).get_json()['changes'][0]['object']
        self.assertEqual((saved['expression'],saved['result']),('(2+3)^2','25'))
        for update in [{'expression':[]},{'result':'x'*1001}]:
            self.assertEqual(self.post(self.change({**value,**update})).status_code,400)
        axes={'type':'diagram','shape':'axes','x':0,'y':0,'width':280,'height':280,'color':'#202631','xStep':.5,'yStep':20}
        self.assertEqual(self.post(self.change(axes)).get_json()['change']['object']['yStep'],20)
        for scale in [0,-1,True,float('nan'),100001]:
            self.assertEqual(self.post(self.change({**axes,'xStep':scale})).status_code,400)

    def test_lesson_import_preserves_source_quality_spacing_and_is_retry_safe(self):
        from whiteboard_materials import ROOT
        own=self.own_board()
        data={'course':'mp','lesson':10,'section':'praca_domowa'}
        self.assertEqual(self.client.post(own+'/lessons',headers=self.student,json=data).status_code,403)
        response=self.client.post(own+'/lessons',headers=self.admin,json=data)
        self.assertEqual(response.status_code,200,response.get_json())
        result=response.get_json();self.assertGreater(result['count'],0)
        pictures=[change['object'] for change in result['changes'] if change['object']['type']=='image']
        self.assertTrue(all(change['object']['width']==40*28 for change in result['changes']))
        previous_bottom=None
        for change in result['changes']:
            value=change['object']
            if value['type']=='header' and previous_bottom is not None:
                self.assertAlmostEqual(value['y']-previous_bottom,18*28,places=2)
            previous_bottom=value['y']+value['height']
        for a,b in zip(pictures,pictures[1:]):self.assertGreaterEqual(b['y']-a['y']-a['height'],28)
        downloaded=self.client.get(own+'/images/'+pictures[0]['imageId'],headers=self.student)
        self.assertEqual(downloaded.data,(ROOT/'mp/lekcja_10/zd1.webp').read_bytes())
        retry=self.client.post(own+'/lessons',headers=self.admin,json=data).get_json()
        self.assertEqual(retry['count'],0)
        with app.app_context():
            from auth_storage import execute
            self.assertEqual(execute('SELECT COUNT(*) AS n FROM wb_images WHERE board_id=?',(own.split('/')[-1],)).fetchone()['n'],0)
        for update in [{'course':'../mp'},{'lesson':False},{'section':[]},{'lesson':999}]:
            self.assertEqual(self.client.post(own+'/lessons',headers=self.admin,json={**data,**update}).status_code,400)

    def test_exam_import_preserves_originals_shared_context_groups_spacing_and_retries(self):
        from whiteboard_materials import EXAM_ROOT, exam_tasks
        own=self.own_board();source='zadania/mp/2025/maj/2025_cke_p_m.json'
        _,tasks=exam_tasks(source)
        chosen=[task for task in tasks if task['file'].startswith(('14.1_','14.2_'))]
        self.assertEqual(len(chosen),2)
        data={'source_id':source,'from_file':chosen[0]['file'],'to_file':chosen[1]['file'],'at':{'x':280,'y':560}}
        response=self.client.post(own+'/exam-tasks',headers=self.admin,json=data)
        self.assertEqual(response.status_code,200,response.get_json());result=response.get_json()
        headers=[c['object'] for c in result['changes'] if c['object']['type']=='header']
        images=[c['object'] for c in result['changes'] if c['object']['type']=='image']
        self.assertEqual((len(headers),len(images),result['count']),(2,4,4))
        self.assertEqual((headers[0]['x'],headers[0]['y']),(280,560))
        self.assertTrue(headers[0]['title'].startswith('Zadanie 14.1 · 2025 · maj'))
        for header in headers:
            group=[value for value in images if value['groupId']==header['groupId']]
            self.assertEqual(len(group),2)
            self.assertTrue(all(value['width']==40*28 for value in group))
        self.assertEqual(images[0]['imageId'],images[2]['imageId'])
        self.assertNotEqual(result['changes'][1]['id'],result['changes'][4]['id'])
        self.assertAlmostEqual(headers[1]['y']-(images[1]['y']+images[1]['height']),18*28,places=2)
        for image in images:
            downloaded=self.client.get(own+'/images/'+image['imageId'],headers=self.student)
            self.assertEqual(downloaded.status_code,200)
            self.assertEqual(downloaded.mimetype,'image/webp')
            expected='14_2025_cke_p_m.webp' if image['imageId']==images[0]['imageId'] else ('14.1_2025_cke_p_m.webp' if image is images[1] else '14.2_2025_cke_p_m.webp')
            self.assertEqual(downloaded.data,(EXAM_ROOT/'mp/2025/maj'/expected).read_bytes())
            downloaded.close()
            self.assertEqual(self.client.get(self.path+'/images/'+image['imageId'],headers=self.student).status_code,403)
        retry=self.client.post(own+'/exam-tasks',headers=self.admin,json=data).get_json()
        self.assertEqual((retry['count'],retry['changes']),(0,[]))
        with app.app_context():
            from auth_storage import execute
            key=own.rsplit('/',1)[1]
            self.assertEqual(execute('SELECT COUNT(*) AS n FROM wb_images WHERE board_id=?',(key,)).fetchone()['n'],0)
            self.assertEqual(execute('SELECT COUNT(*) AS n FROM wb_assets WHERE board_id=?',(key,)).fetchone()['n'],3)
        self.assertEqual(self.client.get('/api/boards/exam-completions',headers=self.student).get_json()['exams'],[])

    def test_exam_task_ranges_and_import_are_available_only_to_assigned_staff(self):
        own=self.own_board();source='zadania/mp/2026/maj/2026_cke_p_m.json'
        query='/api/boards/exam-tasks?source_id='+source
        self.assertEqual(self.client.get(query).status_code,401)
        self.assertEqual(self.client.get(query,headers=self.student).status_code,403)
        rows=self.client.get(query,headers=self.admin).get_json()['tasks']
        self.assertEqual((rows[0]['label'],rows[0]['file']),('Zadanie 1','1_2026_cke_p_m.webp'))
        from teaching import assign_student_teachers
        with app.app_context():
            tutors=[create_user('exam-import-'+secrets.token_hex(4),'Nauczyciel','test-password',role='teacher') for _ in range(2)]
            assign_student_teachers(self.student_id,[tutors[0]['id']])
            auth=[{'Authorization':'Bearer '+app_module.create_auth_token(tutor)} for tutor in tutors]
        data={'source_id':source,'from_file':rows[0]['file'],'to_file':rows[0]['file']}
        self.assertEqual(self.client.post(own+'/exam-tasks',headers=self.student,json=data).status_code,403)
        self.assertEqual(self.client.post(own+'/exam-tasks',headers=auth[1],json=data).status_code,403)
        result=self.client.post(own+'/exam-tasks',headers=auth[0],json=data)
        self.assertEqual(result.status_code,200,result.get_json())
        self.assertEqual(len(result.get_json()['changes']),2)

    def test_exam_import_validates_catalog_range_and_placement_without_partial_writes(self):
        own=self.own_board();source='zadania/mp/2026/maj/2026_cke_p_m.json'
        rows=self.client.get('/api/boards/exam-tasks?source_id='+source,headers=self.admin).get_json()['tasks']
        data={'source_id':source,'from_file':rows[0]['file'],'to_file':rows[1]['file']}
        invalid=[None,[],{'source_id':False},{'source_id':[]},{'source_id':'zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json'},
                 {'source_id':'../private.json'},{**data,'from_file':rows[1]['file'],'to_file':rows[0]['file']},
                 {**data,'from_file':'../x.webp'},{'source_id':source,'from_file':rows[0]['file']},
                 {**data,'at':{'x':-1,'y':0}},{**data,'at':{'x':0,'y':-1}}]
        for body in invalid:
            response=self.client.post(own+'/exam-tasks',headers=self.admin,json=body)
            self.assertIn(response.status_code,[400,404],response.get_json())
        from whiteboard_storage import BoardError
        from whiteboard_materials import asset_file
        visited=[]
        def missing_second(path):
            visited.append(path)
            if len(visited)>1:raise BoardError('Brak pliku.',404)
            return asset_file(path)
        with patch('whiteboard_materials.asset_file',side_effect=missing_second):
            self.assertEqual(self.client.post(own+'/exam-tasks',headers=self.admin,json=data).status_code,404)
        self.assertEqual(self.client.get(own,headers=self.admin).get_json()['changes'],[])
        with app.app_context():
            from auth_storage import execute
            self.assertEqual(execute('SELECT COUNT(*) AS n FROM wb_assets WHERE board_id=?',(own.rsplit('/',1)[1],)).fetchone()['n'],0)

    def test_every_exam_catalog_task_and_context_resolves_to_an_allowed_local_image(self):
        from whiteboard_exams import exam_catalog
        from whiteboard_materials import asset_file, exam_tasks
        from pathlib import Path
        for exam in exam_catalog():
            _,tasks=exam_tasks(exam['id'])
            for task in tasks:
                for file in {task['file'],task.get('contextFile')} - {None}:
                    path=asset_file(f"exams/{Path(exam['id']).parent.relative_to('zadania')}/{file}")
                    self.assertTrue(path.is_file(),path)
        from whiteboard_storage import BoardError
        for source in ['exams/../private.png','exams/mp/2026/maj/../../private.png','exams/mp/2026/maj/x.svg','exams/kurs/mp/lekcja_1/1.png']:
            with self.assertRaises(BoardError):asset_file(source)

    def test_scoped_graphs_reuse_names_and_explicit_links_cannot_cross_boards(self):
        base={'type':'diagram','shape':'axes','x':0,'y':0,'width':448,'height':392,'color':'#202631','stroke':2,'xStep':1,'yStep':1,'functionName':'f','functionRefs':{}}
        rows=[]
        for index in range(12):
            result=self.post(self.change({**base,'expression':f'x+{index}'}))
            self.assertEqual(result.status_code,200,result.get_json());rows.append(result.get_json()['change'])
        derived=self.post(self.change({**base,'functionName':'g','expression':'-f(x)','functionRefs':{'f':rows[0]['id']}}))
        self.assertEqual(derived.status_code,200,derived.get_json())
        root=rows[0]
        cycle={**root['object'],'expression':'-g(x)','functionRefs':{'g':derived.get_json()['change']['id']}}
        self.assertEqual(self.post(self.change(cycle,root['id'],root['version'])).status_code,400)
        self.assertEqual(self.post(self.change({**root['object'],'functionName':'h'},root['id'],root['version'])).status_code,400)
        self.assertEqual(self.post(self.change({**base,'functionName':'g','expression':'-f(x)','functionRefs':{'f':'unknown-source'}})).status_code,400)
        self.assertEqual(self.post(self.change({**base,'functionName':'g','expression':'-f(x)','functionRefs':{}})).status_code,400)
        self.assertEqual(self.post(self.change({**root['object'],'expression':'2*x'},root['id'],root['version'])).status_code,200)

    def test_multiple_graph_functions_share_axes_and_persist_links_colors_and_storage(self):
        key=secrets.token_hex(16)
        base={'type':'diagram','shape':'axes','x':28,'y':56,'width':448,'height':392,'color':'#202631','stroke':2,
              'functionName':'f','expression':'x^2','functionRefs':{},'functions':[{'functionName':'g','expression':'-f(x)+2','functionRefs':{'f':key}}]}
        result=self.post(self.change(base,key));self.assertEqual(result.status_code,200,result.get_json());row=result.get_json()['change']
        self.assertEqual(row['object']['functions'],base['functions'])
        with app.app_context():init_auth_db()
        saved=self.client.get(self.path,headers=self.admin).get_json()['changes'];self.assertEqual(saved[0]['object'],row['object'])
        changed=self.client.post(self.path+'/style',headers=self.admin,json={'op_id':secrets.token_hex(16),'items':[{'id':key,'expected_version':row['version'],'color':'#dc2626'}]})
        self.assertEqual(changed.status_code,200,changed.get_json());self.assertEqual(changed.get_json()['changes'][0]['object']['functions'],base['functions'])
        source=changed.get_json()['changes'][0]
        external={**base,'functionName':'h','expression':'g(x)','functionRefs':{'g':key},'functions':[]}
        other=self.post(self.change(external));self.assertEqual(other.status_code,200,other.get_json())
        self.assertEqual(self.post(self.change({**source['object'],'functions':[]},key,source['version'])).status_code,400)
        cycle={**source['object'],'expression':'g(x)','functionRefs':{'g':key}}
        self.assertEqual(self.post(self.change(cycle,key,source['version'])).status_code,400)
        self.assertEqual(self.post(self.change({**source['object'],'expression':'2*x'},key,source['version'])).status_code,200)

    def test_multiple_graph_functions_reject_duplicates_invalid_definitions_and_missing_sources(self):
        base={'type':'diagram','shape':'axes','x':28,'y':56,'width':448,'height':392,'color':'#202631','functionName':'f','expression':'x^2','functionRefs':{}}
        invalid=[None,{},'x',[None],[{'functionName':'f','expression':'x'}],[{'functionName':'g','expression':'<script>'}],
                 [{'functionName':'g','expression':'x'*201}],[{'functionName':'g','expression':'h(x)','functionRefs':{}}],
                 [{'functionName':'g','expression':'h(x)','functionRefs':{'h':'missing'}}],
                 [{'functionName':'g','expression':'x','functionRefs':[]}],
                 [{'functionName':name,'expression':'x'} for name in 'ghijklmnopqr']]
        for functions in invalid:
            with self.subTest(functions=functions):
                response=self.post(self.change({**base,'functions':functions}));self.assertEqual(response.status_code,400,response.get_json())
        maximum={**base,'functions':[{'functionName':name,'expression':'x'} for name in 'ghijklmnopq']}
        response=self.post(self.change(maximum));self.assertEqual(response.status_code,200,response.get_json())
        self.assertEqual(len(response.get_json()['change']['object']['functions']),11)

    def test_selection_width_changes_are_atomic_and_do_not_change_colors_or_graph_functions(self):
        values=[self.value(),{'type':'diagram','shape':'axes','x':28,'y':56,'width':448,'height':224,'stroke':2,'color':'#202631','expression':'sin(x)','functionRefs':{}}]
        rows=[self.post(self.change(value)).get_json()['change'] for value in values]
        items=[{'id':row['id'],'expected_version':row['version'],'stroke':8} for row in rows]
        op=secrets.token_hex(16);response=self.client.post(self.path+'/style',headers=self.admin,json={'op_id':op,'items':items})
        self.assertEqual(response.status_code,200,response.get_json());changed=response.get_json()['changes']
        for before,after in zip(rows,changed):self.assertEqual(after['object'],{**before['object'],'stroke':8})
        retry=self.client.post(self.path+'/style',headers=self.admin,json={'op_id':op,'items':items});self.assertEqual(retry.get_json(),response.get_json())
        for bad in [None,True,0,21,'3']:
            data={'op_id':secrets.token_hex(16),'items':[{'id':changed[0]['id'],'expected_version':changed[0]['version'],'stroke':bad}]}
            self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json=data).status_code,400)
        text=self.post(self.change({'type':'text','x':0,'y':0,'text':'test','color':'#202631'})).get_json()['change']
        items=[{'id':row['id'],'expected_version':row['version'],'stroke':3} for row in [changed[0],text]]
        self.assertEqual(self.client.post(self.path+'/style',headers=self.admin,json={'op_id':secrets.token_hex(16),'items':items}).status_code,400)
        snapshot=self.client.get(self.path,headers=self.admin).get_json()['changes'];self.assertEqual(next(row['object']['stroke'] for row in snapshot if row['id']==changed[0]['id']),8)

    def test_custom_figure_vertices_and_independent_solid_annotations_survive_storage(self):
        base={'type':'diagram','shape':'triangle','x':28,'y':56,'width':300,'height':200,'color':'#202631','stroke':3,'vertices':[0.123456,0,1,1,0,1]}
        response=self.post(self.change(base));self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(response.get_json()['change']['object']['vertices'],base['vertices'])
        for update in [{'vertices':[]},{'vertices':[0,0,1,1,True,1]},{'vertices':[0,0,1,1,-.01,1]},{'shape':'square'},{'showRadius':True},{'diagonal':True}]:
            self.assertEqual(self.post(self.change({**base,**update})).status_code,400)
        simple={k:v for k,v in base.items() if k!='vertices'}
        for shape,flags in [('cone',{'showRadius':True,'showHeight':False}),('cylinder',{'showRadius':False,'showHeight':True}),('sphere',{'showRadius':True}),('cube',{'diagonal':True}),('cuboid',{'diagonal':True})]:
            response=self.post(self.change({**simple,'shape':shape,**flags}));self.assertEqual(response.status_code,200,response.get_json())
            for key,value in flags.items():self.assertEqual(response.get_json()['change']['object'][key],value)
        self.assertEqual(self.post(self.change({**simple,'shape':'sphere','showHeight':True})).status_code,400)
        self.assertEqual(self.post(self.change({**simple,'shape':'cube','diagonal':'yes'})).status_code,400)
        cot={**simple,'shape':'axes','expression':'cot(x)','functionRefs':{}}
        self.assertEqual(self.post(self.change(cot)).status_code,200)

    def test_quadrilateral_diagonals_circle_radius_and_mirrored_space_diagonal_survive_storage(self):
        base={'x':300,'y':400,'width':180,'height':180,'color':'#202631','stroke':2}
        values=[{'type':'rect','diagonal':True,'diagonal2':True},{'type':'ellipse','showRadius':True}]
        values += [{'type':'diagram','shape':shape,'diagonal':True,'diagonal2':True} for shape in ['square','diamond','parallelogram','trapezoid','right-trapezoid','plane']]
        values += [{'type':'diagram','shape':shape,'diagonal':True,'perspective':'left'} for shape in ['cube','cuboid']]
        for value in values:
            data={**base,**value};response=self.post(self.change(data))
            self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(response.get_json()['change']['object'],data)
        for value in [{'type':'rect','diagonal2':'yes'},{'type':'ellipse','showRadius':1},{'type':'diagram','shape':'cube','perspective':[]},{'type':'diagram','shape':'triangle','diagonal2':True}]:
            self.assertEqual(self.post(self.change({**base,**value})).status_code,400)
        with app.app_context():init_auth_db()
        stored=self.client.get(self.path,headers=self.admin).get_json()['changes']
        self.assertEqual(len([row for row in stored if row['object']]),len(values))

    def test_planar_heights_survive_save_reload_and_can_be_switched_off(self):
        base={'x':300,'y':400,'width':300,'height':200,'color':'#202631','stroke':2,'showHeight':True}
        shapes=['triangle','right-triangle','square','diamond','parallelogram','trapezoid','right-trapezoid','plane']
        values=[{**base,'type':'rect','diagonal':True}]+[{**base,'type':'diagram','shape':shape} for shape in shapes]
        changes=[]
        for value in values:
            response=self.post(self.change(value));self.assertEqual(response.status_code,200,response.get_json())
            changes.append(response.get_json()['change']);self.assertEqual(changes[-1]['object'],value)
        first=changes[0]
        disabled={**first['object'],'showHeight':False}
        response=self.post(self.change(disabled,object_id=first['id'],expected=first['version']))
        self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(response.get_json()['change']['object'],disabled)
        with app.app_context():init_auth_db()
        stored={row['id']:row['object'] for row in self.client.get(self.path,headers=self.admin).get_json()['changes']}
        self.assertEqual(stored[first['id']],disabled)
        for change in changes[1:]:self.assertEqual(stored[change['id']],change['object'])
        for flag in [1,'true',None,[]]:
            for value in [values[0],values[1]]:
                self.assertEqual(self.post(self.change({**value,'showHeight':flag})).status_code,400)
        for shape in ['axes','sphere','sector']:
            self.assertEqual(self.post(self.change({**base,'type':'diagram','shape':shape})).status_code,400)

    def test_axis_names_are_plain_bounded_text_and_keep_the_actual_function_unchanged(self):
        base={'type':'diagram','shape':'axes','x':280,'y':280,'width':448,'height':280,'color':'#202631','stroke':2,'expression':'x^2','xStep':1,'yStep':1,'functionRefs':{}}
        response=self.post(self.change({**base,'xAxisLabel':'t (s)','yAxisLabel':'v (m/s)'}))
        self.assertEqual(response.status_code,200,response.get_json());value=response.get_json()['change']['object']
        self.assertEqual((value['xAxisLabel'],value['yAxisLabel'],value['expression']),('t (s)','v (m/s)','x^2'))
        for bad in ['', ' ', 'x'*25, 'x\ny', [], 1]:
            self.assertEqual(self.post(self.change({**base,'xAxisLabel':bad})).status_code,400)

    def test_class_exam_completion_is_teacher_confirmed_dated_and_linked_to_the_students_board(self):
        own=self.own_board();key=own.rsplit('/',1)[1];source='zadania/mp/2026/maj/2026_cke_p_m.json'
        data={'source_id':source,'completed_on':'2026-01-02'}
        self.assertEqual(self.client.post(own+'/exams',json=data,headers=self.student).status_code,403)
        result=self.client.post(own+'/exams',json=data,headers=self.admin)
        self.assertEqual(result.status_code,200,result.get_json());record=result.get_json()['exams'][0]
        self.assertEqual((record['source_id'],record['board_id'],record['completed_on']),(source,key,'2026-01-02'))
        self.assertEqual(self.client.get('/api/boards/exam-completions',headers=self.student).get_json()['exams'][0],record)
        self.assertEqual(self.client.get(self.path+'/exams',headers=self.student).status_code,403)
        self.assertEqual(self.client.get('/api/boards/exam-completions?owner_id='+str(self.board_owner_id),headers=self.student).status_code,403)
        with app.app_context():
            from auth_storage import progress_for_user
            self.assertEqual(progress_for_user(self.student_id),[])
        self.assertEqual(self.client.delete(own+'/exams',json=data,headers=self.admin).get_json()['exams'],[])

    def test_class_exam_catalog_and_dates_are_validated_without_changing_scores_or_drawings(self):
        self.assertEqual(self.client.get('/api/boards/exam-catalog',headers=self.student).status_code,403)
        catalog=self.client.get('/api/boards/exam-catalog',headers=self.admin).get_json()['exams']
        self.assertEqual(len(catalog),73);self.assertEqual(len({row['id'] for row in catalog}),73)
        own=self.own_board();source=catalog[0]['id']
        for invalid in [None,[],{'source_id':'../private.json','completed_on':'2026-01-02'},
                        {'source_id':source,'completed_on':'2099-01-01'},{'source_id':source,'completed_on':'2026-02-31'},
                        {'source_id':source,'completed_on':'2026-1-2'},{'source_id':source,'completed_on':None}]:
            response=self.client.post(own+'/exams',json=invalid,headers=self.admin)
            self.assertIn(response.status_code,[400,404],response.get_json())
        data={'source_id':source,'completed_on':'2026-01-02'}
        self.client.post(own+'/exams',json=data,headers=self.admin)
        with app.app_context():init_auth_db()
        self.assertEqual(len(self.client.get('/api/boards/exam-completions',headers=self.student).get_json()['exams']),1)
        self.client.delete(own,headers=self.admin)
        self.assertEqual(self.client.get('/api/boards/exam-completions',headers=self.student).get_json()['exams'],[])

    def test_advanced_calculators_have_bounded_parsing_and_exact_results(self):
        own=self.own_board()
        cases=[('binomial',{'n':'10','k':'3'},'120'),('newton',{'b':'1','n':'3'},'x^3 + 3*x^2 + 3*x + 1'),
               ('bernoulli',{'n':'3','k':'2','p':'1/2'},'3/8'),('compound',{'capital':'1000','p':'5','n':'2'},'1102.50'),
               ('quadratic',{'a':'1','b':'-3','c':'2'},'{1, 2}')]
        for mode,params,expected in cases:
            result=self.client.post(own+'/calculate',headers=self.student,json={'mode':mode,'params':params})
            self.assertEqual(result.status_code,200,result.get_json());self.assertEqual(result.get_json()['result'],expected)
            self.assertTrue(result.get_json()['resultTex'])
        for params in [{'n':'import(2)','k':'1'},{'n':'1001','k':'2'},{'n':'2','k':'3'},{'n':'1e1000000','k':'1'}]:
            self.assertEqual(self.client.post(own+'/calculate',headers=self.student,json={'mode':'binomial','params':params}).status_code,400)
        self.assertEqual(self.client.post('/api/boards/'+self.board['id']+'/calculate',headers=self.student,json={'mode':'binomial','params':{'n':'5','k':'2'}}).status_code,403)

    def test_import_repeats_context_for_every_task_and_uses_the_chosen_origin(self):
        from whiteboard_materials import lesson_tasks
        own=self.own_board();tasks=lesson_tasks('mp',9)
        main=[t for t in tasks if (t.get('coursePart') or t.get('section') or 'zadania')=='zadania']
        common=next(t['contextFile'] for t in main if t.get('contextFile') and sum(x.get('contextFile')==t['contextFile'] for x in main)>1)
        result=self.client.post(own+'/lessons',headers=self.admin,json={'course':'mp','lesson':9,'section':'zadania','at':{'x':168,'y':560}}).get_json()
        values=[c['object'] for c in result['changes']]
        self.assertEqual((values[0]['x'],values[0]['y']),(168,560))
        import hashlib
        image_id=hashlib.sha256(f'mp/lekcja_9/{common}'.encode()).hexdigest()[:32]
        self.assertEqual(sum(v.get('imageId')==image_id for v in values),sum(t.get('contextFile')==common for t in main))
        self.assertTrue(all(v['x']==168 for v in values))

    def test_imported_lessons_set_topics_for_full_partial_and_multiple_lessons(self):
        from whiteboard_materials import lesson_tasks
        own=self.own_board();tasks=lesson_tasks('mp',7)
        main=[task for task in tasks if (task.get('coursePart') or task.get('section') or 'zadania')=='zadania']
        body={'course':'mp','lesson':7,'section':'zadania','from_file':main[1]['file'],'to_file':main[-1]['file']}
        partial=self.client.post(own+'/lessons',headers=self.admin,json=body)
        self.assertEqual(partial.status_code,200,partial.get_json())
        topic=str(tasks[0]['topic']).capitalize()
        self.assertEqual(partial.get_json()['board']['title'],topic+' - kontynuacja')
        full=self.client.post(own+'/lessons',headers=self.admin,json={'course':'mp','lesson':7,'section':'zadania'})
        self.assertEqual(full.status_code,200,full.get_json());self.assertEqual(full.get_json()['board']['title'],topic)
        second_tasks=lesson_tasks('mp',6)
        second=self.client.post(own+'/lessons',headers=self.admin,json={'course':'mp','lesson':6,'section':'praca_domowa'})
        self.assertEqual(second.status_code,200,second.get_json())
        self.assertEqual(second.get_json()['board']['title'],str(second_tasks[0]['topic']).capitalize()+'; '+topic)
        self.assertEqual(self.client.get(own+'/info',headers=self.student).get_json()['board']['title'],second.get_json()['board']['title'])

    def test_student_material_lists_are_private_current_and_import_only_selected_homework(self):
        from auth_storage import record_progress,mark_task_for_review
        from whiteboard_materials import lesson_tasks
        own=self.own_board();source='zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json'
        task=next(t for t in lesson_tasks('mp',9) if t.get('coursePart')=='praca_domowa')
        payload={'task_id':source+':'+task['file'],'source_id':source,'file':task['file'],'result':'bad','level':'matura_podstawowa','max_points':task.get('maxPoints',1),'earned_points':0}
        with app.app_context():record_progress(self.student_id,payload);mark_task_for_review(self.student_id,payload)
        for kind in ['review','incorrect']:
            self.assertEqual(self.client.get(own+'/student-tasks?kind='+kind,headers=self.student).status_code,403)
            items=self.client.get(own+'/student-tasks?kind='+kind,headers=self.admin).get_json()['tasks']
            self.assertEqual(len(items),1);self.assertEqual(items[0]['title'],task['title']);self.assertTrue(items[0]['images'])
        items=self.client.get(own+'/student-tasks?kind=review',headers=self.admin).get_json()['tasks']
        data={'kind':'review','task_ids':[items[0]['id']],'at':{'x':280,'y':840}}
        imported=self.client.post(own+'/student-tasks',headers=self.admin,json=data)
        self.assertEqual(imported.status_code,200,imported.get_json())
        self.assertEqual(imported.get_json()['changes'][0]['object']['x'],280)
        self.assertEqual(self.client.post(own+'/student-tasks',headers=self.admin,json={**data,'task_ids':['f'*32]}).status_code,409)
        with app.app_context():record_progress(self.student_id,{**payload,'result':'good','earned_points':payload['max_points']})
        self.assertEqual(self.client.get(own+'/student-tasks?kind=incorrect',headers=self.admin).get_json()['tasks'],[])

    def test_pixel_erasure_is_revisioned_reversible_and_validated(self):
        own=self.own_board()
        value={'type':'erase','x':0,'y':0,'color':'#202631','stroke':24,'points':[0,0,100,100]}
        result=self.client.post(own+'/objects',headers=self.student,json=self.change(value)).get_json()['change']
        self.assertEqual(result['object'],value)
        self.assertEqual(self.client.get(own,headers=self.admin).get_json()['changes'][0],result)
        self.assertEqual(self.client.post(own+'/objects',headers=self.student,json=self.change(None,result['id'],result['version'])).status_code,200)
        for update in [{'stroke':81},{'points':[0,0,1]},{'points':[0,0,float('nan'),1]}]:
            self.assertEqual(self.post(self.change({**value,**update})).status_code,400)

    def test_lesson_import_uses_full_style_headers_and_rolls_back_on_failure(self):
        own=self.own_board()
        data={'course':'mp','lesson':10,'section':'zadania'}
        result=self.client.post(own+'/lessons',headers=self.admin,json=data).get_json()
        headers=[change['object'] for change in result['changes'] if change['object']['type']=='header']
        self.assertTrue(headers);self.assertEqual(headers[0]['title'],'Lekcja 10 - zadanie 1')
        self.assertEqual(headers[0]['maxPoints'],3);self.assertEqual(headers[0]['course'],'mp')
        from whiteboard_storage import save_object,BoardError
        before=self.client.get(own,headers=self.admin).get_json()
        calls=[]
        def fail_second(*args,**kwargs):
            calls.append(1)
            if len(calls)==2:raise BoardError('Próba wycofania')
            return save_object(*args,**kwargs)
        with patch('whiteboard_materials.save_object',side_effect=fail_second):
            self.assertEqual(self.client.post(own+'/lessons',headers=self.admin,json={**data,'section':'praca_domowa'}).status_code,400)
        after=self.client.get(own,headers=self.admin).get_json()
        self.assertEqual(before['board']['revision'],after['board']['revision']);self.assertEqual(before['changes'],after['changes'])
