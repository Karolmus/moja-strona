import hashlib
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase
from unittest.mock import patch

import whiteboard
import test_whiteboard as fixtures
from auth_storage import create_user, execute, get_db
from test_security import app, app_module
from whiteboard_image_cache import ImageCache


class ImageCacheTests(TestCase):
    def test_lru_capacity_and_byte_budget_are_bounded(self):
        cache=ImageCache(max_bytes=8,max_items=2)
        cache.put('a',b'aaaa');cache.put('b',b'bbbb')
        self.assertEqual(cache.get('a',lambda:self.fail('cached')),b'aaaa')
        cache.put('c',b'cccc');self.assertEqual(cache.usage(),{'bytes':8,'items':2,'pending':0})
        called=[];self.assertEqual(cache.get('b',lambda:called.append(True) or b'b'),b'b');self.assertEqual(called,[True])
        cache.put('large',b'123456789');self.assertLessEqual(cache.usage()['bytes'],8)

    def test_expiration_empty_results_and_disabled_cache_do_not_retain_payloads(self):
        clock=[0];cache=ImageCache(max_bytes=8,ttl=10,clock=lambda:clock[0]);cache.put('a',b'aaa');clock[0]=10
        self.assertEqual(cache.usage()['bytes'],0)
        self.assertIsNone(cache.get('missing',lambda:None));self.assertEqual(cache.usage()['items'],0)
        disabled=ImageCache(max_bytes=0);disabled.put('a',b'aaa')
        self.assertEqual(disabled.get('a',lambda:b'new'),b'new');self.assertEqual(disabled.usage()['bytes'],0)

    def test_concurrent_requests_for_one_blob_share_one_database_read(self):
        cache=ImageCache();started=threading.Event();release=threading.Event();calls=[]
        def load():calls.append(True);started.set();self.assertTrue(release.wait(5));return b'picture'
        with ThreadPoolExecutor(max_workers=8) as executor:
            owner=executor.submit(cache.get,'one',load);self.assertTrue(started.wait(5))
            others=[executor.submit(cache.get,'one',load) for _ in range(7)]
            release.set();self.assertEqual([owner.result(),*[item.result() for item in others]],[b'picture']*8)
        self.assertEqual(calls,[True]);self.assertEqual(cache.usage()['pending'],0)

    def test_failed_loads_are_not_cached_or_left_in_flight(self):
        cache=ImageCache()
        def fail():raise ValueError('temporary failure')
        with self.assertRaises(ValueError):cache.get('one',fail)
        self.assertEqual(cache.usage(),{'bytes':0,'items':0,'pending':0})
        self.assertEqual(cache.get('one',lambda:b'recovered'),b'recovered')

    def test_loading_one_image_does_not_block_another_image(self):
        cache=ImageCache();started=threading.Event();release=threading.Event()
        def slow():started.set();self.assertTrue(release.wait(5));return b'slow'
        with ThreadPoolExecutor(max_workers=2) as executor:
            first=executor.submit(cache.get,'a',slow);self.assertTrue(started.wait(5))
            try:self.assertEqual(executor.submit(cache.get,'b',lambda:b'fast').result(timeout=2),b'fast')
            finally:release.set()
            self.assertEqual(first.result(),b'slow')


class ImageDownloadBandwidthTests(TestCase):
    def setUp(self):
        self.fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');self.fixture.setUp()
        self.client=self.fixture.client;self.cache=app.extensions['whiteboard_image_cache'];self.cache.clear()
        self.path=self.fixture.own_board();self.board_id=self.path.rsplit('/',1)[1]
        self.raw=self.fixture.image(large=True)
        upload=self.client.post(self.path+'/images',headers=self.fixture.student,data=self.raw)
        self.assertEqual(upload.status_code,201,upload.get_json())
        self.image_id=upload.get_json()['image_id'];self.target=self.path+'/images/'+self.image_id
        self.etag='"'+hashlib.sha256(self.raw).hexdigest()+'"'

    def tearDown(self):
        self.cache.clear();self.fixture.tearDown()

    def get(self,headers=None,method='get',path=None):
        queries=[];original=whiteboard.execute
        def traced(sql,values=()):queries.append(sql);return original(sql,values)
        with patch.object(whiteboard,'execute',side_effect=traced):
            response=getattr(self.client,method)(path or self.target,headers=headers or self.fixture.student)
        return response,[sql for sql in queries if 'SELECT data FROM wb_image_blobs' in sql or 'SELECT mime,data FROM wb_images' in sql]

    def test_fresh_upload_is_served_to_teacher_and_student_without_reading_it_back_from_neon(self):
        for headers in [self.fixture.admin,self.fixture.student]:
            response,reads=self.get(headers);self.assertEqual(response.status_code,200);self.assertEqual(response.data,self.raw);self.assertEqual(reads,[])

    def test_cold_conditional_requests_do_not_select_any_image_bytes(self):
        self.cache.clear()
        for validator in [self.etag,'W/'+self.etag,'"unrelated", '+self.etag,'*']:
            response,reads=self.get({**self.fixture.student,'If-None-Match':validator})
            self.assertEqual(response.status_code,304);self.assertEqual(response.data,b'');self.assertEqual(reads,[])
            self.assertEqual(response.headers['Cache-Control'],'private, no-cache');self.assertIn('Authorization',response.vary);self.assertIn('X-Board-Access',response.vary)

    def test_head_returns_size_and_validator_without_downloading_payload(self):
        self.cache.clear();response,reads=self.get(method='head')
        self.assertEqual(response.status_code,200);self.assertEqual(response.data,b'');self.assertEqual(response.content_length,len(self.raw));self.assertEqual(response.headers['ETag'],self.etag);self.assertEqual(reads,[])

    def test_failed_precondition_has_an_empty_body_with_the_correct_length(self):
        self.cache.clear();response,reads=self.get({**self.fixture.student,'If-Match':'"outdated"'})
        self.assertEqual(response.status_code,412);self.assertEqual(response.data,b'');self.assertEqual(response.content_length,0);self.assertEqual(reads,[])

    def test_cold_first_download_is_shared_by_subsequent_full_requests_and_boards(self):
        second=self.client.post('/api/boards',headers=self.fixture.admin,json={'owner_id':self.fixture.student_id,'title':'Drugie zajęcia'}).get_json()['board']['id']
        uploaded=self.client.post('/api/boards/'+second+'/images',headers=self.fixture.student,data=self.raw).get_json()['image_id']
        self.cache.clear();response,reads=self.get();self.assertEqual(response.data,self.raw);self.assertEqual(len(reads),1)
        response,reads=self.get(path='/api/boards/'+second+'/images/'+uploaded);self.assertEqual(response.data,self.raw);self.assertEqual(reads,[])

    def test_cached_data_never_bypasses_missing_authorization_deleted_boards_or_revoked_links(self):
        for headers,status in [({'If-None-Match':self.etag},401),({**self.fixture.student,'If-None-Match':self.etag},403)]:
            path=self.fixture.path+'/images/'+self.image_id if status==403 else self.target
            response,reads=self.get(headers,path=path);self.assertEqual(response.status_code,status);self.assertEqual(reads,[])
        token=self.client.post(f'/api/boards/students/{self.fixture.student_id}/access-link',headers=self.fixture.admin,json={}).get_json()['token']
        response,reads=self.get({'X-Board-Access':token});self.assertEqual(response.data,self.raw);self.assertEqual(reads,[])
        self.client.post(f'/api/boards/students/{self.fixture.student_id}/access-link',headers=self.fixture.admin,json={'rotate':True})
        response,_=self.get({'X-Board-Access':token,'If-None-Match':self.etag});self.assertEqual(response.status_code,403)
        self.client.delete(self.path,headers=self.fixture.admin)
        response,_=self.get();self.assertEqual(response.status_code,404)

    def test_teacher_assignment_is_rechecked_even_for_cached_or_conditional_images(self):
        from teaching import assign_student
        with app.app_context():
            teacher=create_user('image-teacher-'+self.board_id,'Nauczyciel','test-password',role='teacher')
            assign_student(self.fixture.student_id,teacher['id']);headers={'Authorization':'Bearer '+app_module.create_auth_token(teacher)}
        self.assertEqual(self.get(headers)[0].status_code,200)
        with app.app_context():
            execute('DELETE FROM student_teachers WHERE student_id=? AND teacher_id=?',(self.fixture.student_id,teacher['id']));get_db().commit()
        self.assertEqual(self.get({**headers,'If-None-Match':self.etag})[0].status_code,403)

    def test_recompression_changes_validator_and_content_even_with_original_bytes_in_cache(self):
        replacement=self.fixture.image();digest=hashlib.sha256(replacement).hexdigest()
        with app.app_context():
            execute('INSERT INTO wb_image_blobs(id,mime,data,size) VALUES(?,?,?,?)',(digest,'image/png',replacement,len(replacement)))
            execute('UPDATE wb_images SET blob_id=?,size=? WHERE board_id=? AND id=?',(digest,len(replacement),self.board_id,self.image_id));get_db().commit()
        response,reads=self.get({**self.fixture.student,'If-None-Match':self.etag})
        self.assertEqual(response.status_code,200);self.assertEqual(response.data,replacement);self.assertNotEqual(response.headers['ETag'],self.etag);self.assertEqual(len(reads),1)

    def test_missing_resource_does_not_return_304_for_a_wildcard(self):
        response,_=self.get({**self.fixture.student,'If-None-Match':'*'},path=self.path+'/images/missing-image-01');self.assertEqual(response.status_code,404)

    def test_archive_replacement_during_a_cold_read_reloads_current_metadata(self):
        replacement=self.fixture.image();digest=hashlib.sha256(replacement).hexdigest();old=hashlib.sha256(self.raw).hexdigest();self.cache.clear()
        original=whiteboard.execute;replaced=False
        def execute_after_replacement(sql,values=()):
            nonlocal replaced
            if sql=='SELECT data FROM wb_image_blobs WHERE id=?' and values==(old,) and not replaced:
                replaced=True
                original('INSERT INTO wb_image_blobs(id,mime,data,size) VALUES(?,?,?,?)',(digest,'image/png',replacement,len(replacement)))
                original('UPDATE wb_images SET blob_id=?,size=? WHERE board_id=? AND id=?',(digest,len(replacement),self.board_id,self.image_id))
                original('DELETE FROM wb_image_blobs WHERE id=?',(old,));get_db().commit()
            return original(sql,values)
        with patch.object(whiteboard,'execute',side_effect=execute_after_replacement):response=self.client.get(self.target,headers=self.fixture.student)
        self.assertEqual(response.status_code,200);self.assertEqual(response.data,replacement);self.assertTrue(replaced)
