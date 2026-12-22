from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase

import test_whiteboard as fixtures
from auth_storage import create_user
from test_security import app, app_module


class PersonalWhiteboardTests(TestCase):
    def setUp(self):
        self.fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');self.fixture.setUp();self.client=self.fixture.client
        with app.app_context():
            teacher=create_user('notes-'+self.fixture.board['id'],'Nauczyciel notatek','test-password',role='teacher')
            other=create_user('other-notes-'+self.fixture.board['id'],'Inny nauczyciel','test-password',role='teacher')
            self.teacher={'Authorization':'Bearer '+app_module.create_auth_token(teacher)};self.other={'Authorization':'Bearer '+app_module.create_auth_token(other)}

    def tearDown(self):self.fixture.tearDown()

    def test_staff_get_one_persistent_private_workspace_without_a_student(self):
        first=self.client.post('/api/boards/personal',headers=self.teacher,json={});self.assertEqual(first.status_code,200)
        board=first.get_json()['board'];self.assertIsNone(board['owner_id']);self.assertTrue(board['personal_owner_id'])
        again=self.client.post('/api/boards/personal',headers=self.teacher,json={}).get_json()['board'];self.assertEqual(again['id'],board['id'])
        path='/api/boards/'+board['id'];change=self.fixture.change()
        self.assertEqual(self.client.post(path+'/objects',headers=self.teacher,json=change).status_code,200)
        self.assertEqual(self.client.get(path,headers=self.teacher).get_json()['changes'][0]['object'],change['object'])
        self.assertEqual(self.client.get('/api/boards',headers=self.fixture.admin).get_json()['boards'],[])

    def test_other_teachers_admins_students_and_public_links_cannot_read_private_notes(self):
        board=self.client.post('/api/boards/personal',headers=self.teacher,json={}).get_json()['board'];path='/api/boards/'+board['id']
        token=self.client.post(f'/api/boards/students/{self.fixture.student_id}/access-link',headers=self.fixture.admin,json={}).get_json()['token']
        for headers in [self.other,self.fixture.admin,self.fixture.student,{'X-Board-Access':token}]:
            for suffix in ['', '/info','/images/missing-image-01']:
                self.assertEqual(self.client.get(path+suffix,headers=headers).status_code,403)
        self.assertEqual(self.client.post('/api/boards/personal',headers=self.fixture.student,json={}).status_code,403)

    def test_personal_images_and_calculators_keep_existing_authorization_and_functions(self):
        board=self.client.post('/api/boards/personal',headers=self.teacher,json={}).get_json()['board'];path='/api/boards/'+board['id'];raw=self.fixture.image()
        image=self.client.post(path+'/images',headers=self.teacher,data=raw).get_json()['image_id']
        self.assertEqual(self.client.get(path+'/images/'+image,headers=self.teacher).data,raw)
        self.assertEqual(self.client.get(path+'/images/'+image,headers=self.other).status_code,403)
        calculation=self.client.post(path+'/calculate',headers=self.teacher,json={'mode':'binomial','params':{'n':'5','k':'2'}})
        self.assertEqual(calculation.get_json()['result'],'10')

    def test_concurrent_opening_does_not_create_multiple_workspaces(self):
        def open_workspace(_):
            with app.test_client() as client:
                response=client.post('/api/boards/personal',headers=self.teacher,json={});self.assertEqual(response.status_code,200);return response.get_json()['board']['id']
        with ThreadPoolExecutor(max_workers=4) as executor:ids=list(executor.map(open_workspace,range(8)))
        self.assertEqual(len(set(ids)),1)
