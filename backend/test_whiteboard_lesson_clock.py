from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase
from unittest.mock import patch

import test_whiteboard as fixtures
from test_security import app
from whiteboard_lesson_clock import snapshot


class SharedLessonClockTests(TestCase):
    def setUp(self):
        self.fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');self.fixture.setUp()
        self.path=self.fixture.own_board();self.time=1000
        self.clock=patch('whiteboard_storage.presence_now',side_effect=lambda:self.time);self.clock.start()

    def tearDown(self):self.clock.stop();self.fixture.tearDown()

    def presence(self,who,active=True,client=None):
        response=self.fixture.client.post(self.path+'/presence',headers=self.fixture.admin if who=='teacher' else self.fixture.student,
            json={'client_id':client or who+'-clock-001','active':active})
        self.assertEqual(response.status_code,200,response.get_json());return response.get_json()['lesson_clock']

    def read(self):return self.fixture.client.get(self.path,headers=self.fixture.admin).get_json()['board']['lesson_clock']

    def test_only_shared_time_is_accumulated_across_pauses_and_reconnections(self):
        self.assertEqual(self.presence('teacher')['remaining'],0)
        self.time=1010;self.assertEqual(self.presence('student')['seconds'],0)
        self.time=1020;self.assertEqual(self.presence('teacher')['seconds'],10)
        self.time=1025;self.assertEqual(self.presence('student',False),{'seconds':15,'remaining':0,'at':1025})
        self.time=1050;self.assertEqual(self.presence('teacher')['seconds'],15)
        self.time=1060;self.presence('student')
        self.time=1070;self.assertEqual(self.presence('student')['seconds'],25)
        self.time=1075;self.assertEqual(self.presence('teacher',False)['seconds'],30)
        self.time=1080;self.presence('student');self.time=1120;self.assertEqual(self.read()['seconds'],30)

    def test_student_alone_does_not_run_the_clock_and_lost_connections_expire(self):
        self.presence('student');self.time=1010;self.presence('teacher')
        self.time=2000;self.assertEqual(self.read(),{'seconds':25,'remaining':0,'at':2000})
        self.presence('teacher');self.time=2010;self.assertEqual(self.presence('student')['seconds'],25)
        self.time=2015;self.assertEqual(self.read()['seconds'],30)

    def test_multiple_tabs_do_not_double_count_and_leaving_one_tab_keeps_the_other_active(self):
        self.presence('teacher');self.presence('student');self.presence('student',client='student-clock-002')
        self.time=1010;self.assertGreater(self.presence('student',False)['remaining'],0)
        self.time=1015;self.assertEqual(self.read()['seconds'],15)
        self.assertEqual(self.presence('student',False,'student-clock-002')['remaining'],0)

    def test_concurrent_heartbeats_settle_a_shared_interval_once(self):
        self.presence('teacher');self.presence('student');self.time=1010
        def beat(index):
            with app.test_client() as client:
                response=client.post(self.path+'/presence',headers=self.fixture.admin,json={'client_id':f'teacher-tab-{index:04}'})
                self.assertEqual(response.status_code,200);return response.get_json()['lesson_clock']['seconds']
        with ThreadPoolExecutor(max_workers=4) as executor:values=list(executor.map(beat,range(8)))
        self.assertEqual(values,[10]*8);self.assertEqual(self.read()['seconds'],10)

    def test_clients_cannot_submit_clock_values_or_delete_another_users_presence(self):
        self.presence('teacher');self.presence('student');self.time=1010
        self.assertGreater(self.presence('student',False,'teacher-clock-001')['remaining'],0)
        response=self.fixture.client.post(self.path+'/presence',headers=self.fixture.student,json={'client_id':'student-clock-001','active':'false'})
        self.assertEqual(response.status_code,400)
        self.assertEqual(snapshot({'lesson_elapsed':7,'lesson_checkpoint':100,'lesson_active_until':110},200)['seconds'],17)
