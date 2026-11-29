import secrets
import sqlite3
from unittest import TestCase

from test_security import app, app_module
from auth_storage import create_user, get_user_by_id, record_progress, mark_task_for_review
from teaching import assign_student, migrate_roles


class TeachingTests(TestCase):
    def setUp(self):
        self.previous_rate=app_module.RATE_LIMIT_ENABLED
        app_module.RATE_LIMIT_ENABLED=False
        self.client=app.test_client()
        with app.app_context():
            self.admin=self.account('admin')
            self.teacher=self.account('teacher')
            self.other_teacher=self.account('teacher')
            self.student=self.account('student',self.teacher['id'])
            self.other=self.account('student',self.other_teacher['id'])

    def tearDown(self):
        app_module.RATE_LIMIT_ENABLED=self.previous_rate

    def account(self,role,teacher_id=None):
        return create_user('teacher-test-'+secrets.token_hex(8),role,'test-password',role=role,teacher_id=teacher_id)

    def headers(self,user):
        return {'Authorization':'Bearer '+app_module.create_auth_token(user)}

    def test_teacher_list_and_student_assignment_are_private(self):
        headers=self.headers(self.teacher)
        data=self.client.get('/api/admin/students',headers=headers).get_json()
        self.assertEqual([s['id'] for s in data['students']],[self.student['id']])
        for target in [self.other,self.admin,self.other_teacher]:
            for suffix in ['progress','review-tasks','speed-training','credentials']:
                self.assertEqual(self.client.get(f"/api/admin/students/{target['id']}/{suffix}",headers=headers).status_code,403)
        for suffix in ['progress','review-tasks','speed-training','credentials']:
            self.assertEqual(self.client.get(f"/api/admin/students/{self.student['id']}/{suffix}",headers=headers).status_code,200)

    def test_teacher_can_create_student_but_cannot_choose_ownership_or_access(self):
        headers=self.headers(self.teacher)
        base={'email':'new-student-'+secrets.token_hex(6),'display_name':'Nowy uczeń','level':'matura_podstawowa'}
        for forbidden in [{'role':'admin'},{'teacher_id':self.other_teacher['id']},{'is_active':False},{'full_course_access':True}]:
            self.assertEqual(self.client.post('/api/admin/students',headers=headers,json={**base,**forbidden}).status_code,403)
        response=self.client.post('/api/admin/students',headers=headers,json=base)
        self.assertEqual(response.status_code,201,response.get_json())
        saved=response.get_json()['student']
        self.assertEqual(saved['role'],'student');self.assertEqual(saved['teacher_id'],self.teacher['id'])
        self.assertTrue(saved['is_active']);self.assertFalse(saved['full_course_access'])
        self.assertNotIn('password_hash',saved)

    def test_teacher_cannot_manage_global_accounts_and_services(self):
        headers=self.headers(self.teacher);student=self.student['id']
        routes=[('get','/api/admin/teachers'),('post','/api/admin/teachers'),
                ('patch',f"/api/admin/teachers/{self.other_teacher['id']}"),('delete',f"/api/admin/teachers/{self.other_teacher['id']}"),
                ('get','/api/admin/analytics'),('get','/api/admin/site-prices'),('patch','/api/admin/site-prices'),
                ('get','/api/admin/contact-messages'),('get','/api/admin/contact-message-counts'),
                ('delete',f'/api/admin/students/{student}'),('post',f'/api/admin/students/{student}/password'),
                ('post',f'/api/admin/students/{student}/parent-access'),('delete',f'/api/admin/students/{student}/parent-access')]
        for method,path in routes:
            with self.subTest(path=path,method=method):
                self.assertEqual(getattr(self.client,method)(path,headers=headers,json={}).status_code,403)
        for data in [{'is_active':False},{'full_course_access':True},{'teacher_id':self.other_teacher['id']},{'role':'admin'}]:
            self.assertEqual(self.client.patch(f'/api/admin/students/{student}',headers=headers,json=data).status_code,403)
        self.assertEqual(self.client.patch(f'/api/admin/students/{student}',headers=headers,json={'display_name':'Nowe imię'}).status_code,200)

    def test_admin_creates_teacher_assigns_reassigns_and_deletes_without_deleting_students(self):
        ah=self.headers(self.admin)
        response=self.client.post('/api/admin/teachers',headers=ah,json={'email':'t-'+secrets.token_hex(6),'display_name':'Korepetytor'})
        self.assertEqual(response.status_code,201);teacher=response.get_json()['teacher']
        self.assertNotIn('password_hash',teacher)
        self.assertEqual(self.client.patch(f"/api/admin/students/{self.student['id']}",headers=ah,json={'teacher_id':teacher['id']}).status_code,200)
        listing=self.client.get('/api/admin/teachers',headers=ah).get_json()['teachers']
        found=next(t for t in listing if t['id']==teacher['id'])
        self.assertEqual([s['id'] for s in found['students']],[self.student['id']])
        self.assertEqual(self.client.get(f"/api/admin/students/{self.student['id']}/progress",headers=self.headers(self.teacher)).status_code,403)
        self.assertEqual(self.client.delete(f"/api/admin/teachers/{teacher['id']}",headers=ah).status_code,200)
        with app.app_context():
            self.assertIsNotNone(get_user_by_id(self.student['id']))
            self.assertIsNone(get_user_by_id(self.student['id'])['teacher_id'])
        for invalid in [self.admin['id'],self.other['id'],True,'2',-1]:
            self.assertEqual(self.client.patch(f"/api/admin/students/{self.student['id']}",headers=ah,json={'teacher_id':invalid}).status_code,400)

    def test_teacher_password_and_active_status_revoke_existing_sessions(self):
        ah=self.headers(self.admin);th=self.headers(self.teacher);path=f"/api/admin/teachers/{self.teacher['id']}"
        self.assertEqual(self.client.patch(path,headers=ah,json={'password':'replacement-password'}).status_code,200)
        self.assertEqual(self.client.get('/api/admin/students',headers=th).status_code,401)
        login=self.client.post('/api/auth/login',json={'email':self.teacher['email'],'password':'replacement-password'})
        self.assertEqual(login.status_code,200)
        new_headers={'Authorization':'Bearer '+login.get_json()['token']}
        self.assertEqual(self.client.patch(path,headers=ah,json={'is_active':False}).status_code,200)
        self.assertIn(self.client.get('/api/admin/students',headers=new_headers).status_code,[401,403])

    def test_teacher_can_grade_and_resolve_only_own_students_even_by_record_id(self):
        source='zadania/kurs/mp/lekcja_5/lekcja_5_zadania_dowodowe.json'
        tasks=app_module.read_course_json(source.removeprefix('zadania/kurs/'))
        task=next(t for t in tasks if t.get('teacherGraded'))
        own=[];other=[]
        with app.app_context():
            for student,destination in [(self.student,own),(self.other,other)]:
                data={'task_id':source+':'+task['file'],'source_id':source,'file':task['file'],'level':student['level'],
                      'result':'bad','teacher_review_pending':True,'max_points':task['maxPoints']}
                destination.append(record_progress(student['id'],data))
                destination.append(mark_task_for_review(student['id'],data)[0])
        th=self.headers(self.teacher)
        for record,review,expected in [(own[0],own[1],200),(other[0],other[1],403)]:
            self.assertEqual(self.client.patch(f"/api/admin/progress/{record['id']}/score",headers=th,json={'earned_points':1}).status_code,expected)
            self.assertEqual(self.client.patch(f"/api/admin/review-tasks/{review['id']}",headers=th,json={'is_resolved':True}).status_code,expected)
        for student,expected in [(self.student,200),(self.other,403)]:
            response=self.client.delete(f"/api/admin/students/{student['id']}/progress",headers=th,json={'source_id':source,'files':[task['file']]})
            self.assertEqual(response.status_code,expected)

    def test_teacher_whiteboards_and_live_view_are_scoped_to_assigned_student(self):
        ah=self.headers(self.admin);th=self.headers(self.teacher)
        def room(student):
            response=self.client.post('/api/boards',headers=ah,json={'title':'Lekcja','owner_id':student['id']})
            self.assertEqual(response.status_code,201);return '/api/boards/'+response.get_json()['board']['id']
        own,other=room(self.student),room(self.other)
        self.assertEqual(self.client.get(own,headers=th).status_code,200)
        self.assertEqual(self.client.get(other,headers=th).status_code,403)
        for suffix in ['/info','/images/'+'a'*32,'/student-tasks?kind=review','/student-tasks?kind=incorrect']:
            self.assertEqual(self.client.get(other+suffix,headers=th).status_code,403)
        self.assertEqual(self.client.get('/api/boards',headers=th).status_code,403)
        self.assertEqual(self.client.post('/api/boards',headers=th,json={'title':'Nowa','owner_id':self.other['id']}).status_code,403)
        self.assertEqual(self.client.get('/api/boards/students',headers=th).get_json()['students'][0]['id'],self.student['id'])
        live={'client_id':secrets.token_hex(16),'sequence':1,'view':{'x':0,'y':0,'width':800,'height':600}}
        self.assertEqual(self.client.post(own+'/live',headers=th,json=live).status_code,200)
        with app.app_context():assign_student(self.student['id'],self.other_teacher['id'])
        self.assertEqual(self.client.post(own+'/live',headers=th,json=live).status_code,403)

    def test_existing_sqlite_roles_migrate_without_losing_relations_indexes_or_sequence(self):
        db=sqlite3.connect(':memory:');db.row_factory=sqlite3.Row;db.execute('PRAGMA foreign_keys=ON')
        db.executescript("""CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,role TEXT CHECK(role IN ('admin', 'student')));
            CREATE INDEX users_email_custom ON users(email);
            CREATE TABLE children(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE);
            INSERT INTO users(id,email,role) VALUES(50,'student','student');
            INSERT INTO children VALUES(50); INSERT INTO users(id,email,role) VALUES(99,'deleted','student'); DELETE FROM users WHERE id=99;""")
        migrate_roles(db);migrate_roles(db)
        self.assertEqual(db.execute('SELECT user_id FROM children').fetchone()[0],50)
        self.assertIsNotNone(db.execute("SELECT name FROM sqlite_master WHERE name='users_email_custom'").fetchone())
        db.execute("INSERT INTO users(email,role) VALUES('teacher','teacher')")
        self.assertGreater(db.execute("SELECT id FROM users WHERE role='teacher'").fetchone()[0],99)
        self.assertEqual(db.execute('PRAGMA foreign_keys').fetchone()[0],1)
        self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[])
        db.close()

    def test_school_preparation_account_has_exams_but_no_course_assets_or_course_submissions(self):
        response=self.client.post('/api/admin/students',headers=self.headers(self.teacher),json={'display_name':'Szkolny','email':'school-'+secrets.token_hex(6),'learning_mode':'school','level':'matura_podstawowa'})
        self.assertEqual(response.status_code,201,response.get_json());user_id=response.get_json()['student']['id']
        with app.app_context():user=get_user_by_id(user_id)
        self.assertEqual(user['learning_mode'],'school');headers=self.headers(user)
        for path in ['mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json','mp/lekcja_9/zd4_1.webp']:
            self.assertEqual(self.client.get('/api/course-assets/'+path,headers=headers).status_code,403)
        self.assertFalse(app_module.has_full_course_access({**user,'full_course_access':True}))
        source='zadania/kurs/mp/lekcja_5/lekcja_5_zadania_dowodowe.json'
        task=next(t for t in app_module.read_course_json(source.removeprefix('zadania/kurs/')) if t.get('coursePart')=='praca_domowa')
        payload={'task_id':source+':'+task['file'],'source_id':source,'file':task['file'],'result':'bad'}
        self.assertEqual(self.client.post('/api/progress',headers=headers,json=payload).status_code,400)
        exam={'source_id':'zadania/mp/2025/maj/2025_cke_p_m.json','file':'1.png'};exam['task_id']=exam['source_id']+':'+exam['file']
        self.assertEqual(app_module.validated_task_data(exam,user)['source_id'],exam['source_id'])
        for mode in [True,{},'other']:
            self.assertEqual(self.client.post('/api/admin/students',headers=self.headers(self.admin),json={'display_name':'Błąd','email':'invalid-'+secrets.token_hex(6),'learning_mode':mode}).status_code,400)
