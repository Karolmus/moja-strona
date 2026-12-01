import secrets
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase

from test_security import app, app_module
from auth_storage import create_user, get_user_by_id, record_progress, mark_task_for_review
from teaching import assign_student, assign_student_teachers, student_teacher_ids, migrate_roles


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
        for forbidden in [{'role':'admin'},{'teacher_id':self.other_teacher['id']},{'teacher_ids':[self.other_teacher['id']]},{'is_active':False},{'full_course_access':True}]:
            self.assertEqual(self.client.post('/api/admin/students',headers=headers,json={**base,**forbidden}).status_code,403)
        response=self.client.post('/api/admin/students',headers=headers,json=base)
        self.assertEqual(response.status_code,201,response.get_json())
        saved=response.get_json()['student']
        self.assertEqual(saved['role'],'student');self.assertEqual(saved['teacher_id'],self.teacher['id'])
        self.assertTrue(saved['is_active']);self.assertFalse(saved['full_course_access'])
        self.assertNotIn('password_hash',saved)

    def test_admin_is_a_selectable_teacher_and_new_students_default_to_the_creating_admin(self):
        ah=self.headers(self.admin)
        listing=self.client.get('/api/admin/teachers',headers=ah).get_json()
        self.assertEqual(listing['default_teacher_id'],self.admin['id'])
        self.assertTrue(any(t['id']==self.admin['id'] and t['role']=='admin' for t in listing['teachers']))
        base={'email':'default-owner-'+secrets.token_hex(6),'display_name':'Uczeń administratora'}
        response=self.client.post('/api/admin/students',headers=ah,json=base)
        self.assertEqual(response.status_code,201,response.get_json())
        self.assertEqual(response.get_json()['student']['teacher_ids'],[self.admin['id']])
        chosen=self.client.post('/api/admin/students',headers=ah,json={**base,'email':'chosen-'+secrets.token_hex(6),'teacher_ids':[self.teacher['id'],self.admin['id']]})
        self.assertEqual(chosen.status_code,201,chosen.get_json())
        self.assertEqual(chosen.get_json()['student']['teacher_ids'],sorted([self.teacher['id'],self.admin['id']]))
        invalid_email='invalid-owner-'+secrets.token_hex(6)
        self.assertEqual(self.client.post('/api/admin/students',headers=ah,json={**base,'email':invalid_email,'teacher_ids':[self.other['id']]}).status_code,400)
        with app.app_context():
            from auth_storage import get_user_by_email
            self.assertIsNone(get_user_by_email(invalid_email))
        self.assertEqual(self.client.patch(f"/api/admin/teachers/{self.admin['id']}",headers=ah,json={'is_active':False}).status_code,404)
        self.assertEqual(self.client.delete(f"/api/admin/teachers/{self.admin['id']}",headers=ah).status_code,404)

    def test_configured_administrator_uses_the_owner_name_without_changing_login_or_password(self):
        with app.app_context():
            from auth_storage import ensure_admin_user,sync_admin_user,execute,get_db
            from werkzeug.security import check_password_hash
            email='owner-name-'+secrets.token_hex(6)
            user,created=ensure_admin_user(email,'test-owner-password');self.assertTrue(created)
            self.assertEqual(user['display_name'],'Karol Musioł')
            execute('UPDATE users SET display_name=? WHERE id=?',('Administrator',user['id']));get_db().commit()
            updated,_=sync_admin_user(email)
            self.assertEqual(updated['display_name'],'Karol Musioł');self.assertEqual(updated['email'],email)
            self.assertTrue(check_password_hash(updated['password_hash'],'test-owner-password'))

    def test_teacher_account_is_created_with_generated_login_password_and_random_reset_revokes_old_sessions(self):
        ah=self.headers(self.admin);passwords=[]
        for _ in range(2):
            email='generated-tutor-'+secrets.token_hex(6)
            response=self.client.post('/api/admin/teachers',headers=ah,json={'email':email,'display_name':'Nowy nauczyciel'})
            self.assertEqual(response.status_code,201,response.get_json());result=response.get_json();password=result['temporary_password'];passwords.append(password)
            self.assertEqual(len(password),14);self.assertEqual(result['teacher']['role'],'teacher');self.assertNotIn('password_hash',result['teacher'])
            logged=self.client.post('/api/auth/login',json={'email':email,'password':password});self.assertEqual(logged.status_code,200)
        self.assertNotEqual(passwords[0],passwords[1])
        old={'Authorization':'Bearer '+logged.get_json()['token']};teacher_id=result['teacher']['id']
        reset=self.client.post(f'/api/admin/teachers/{teacher_id}/password',headers=ah,json={})
        self.assertEqual(reset.status_code,200,reset.get_json());new_password=reset.get_json()['temporary_password'];self.assertNotEqual(new_password,password)
        self.assertEqual(self.client.get('/api/admin/students',headers=old).status_code,401)
        self.assertEqual(self.client.post('/api/auth/login',json={'email':email,'password':new_password}).status_code,200)
        self.assertEqual(self.client.post('/api/auth/login',json={'email':email,'password':password}).status_code,401)
        self.assertEqual(self.client.post(f"/api/admin/teachers/{self.admin['id']}/password",headers=ah,json={}).status_code,404)
        self.assertEqual(self.client.post(f'/api/admin/teachers/{teacher_id}/password',headers=self.headers(self.other_teacher),json={}).status_code,403)

    def test_missing_and_blank_logins_use_role_specific_name_formats(self):
        suffix=secrets.token_hex(6)
        name=f'  ŁUCJA{suffix}  Żółć  '
        bases={'student':f'lucja{suffix}.z','teacher':f'lucja{suffix}_zolc'}
        cases=[('students',{},'student'),('teachers',{'email':''},'teacher'),
               ('students',{'email':'   '},'student'),('teachers',{'email':None},'teacher')]
        for index,(route,extra,role) in enumerate(cases):
            response=self.client.post('/api/admin/'+route,headers=self.headers(self.admin),json={'display_name':name,**extra})
            self.assertEqual(response.status_code,201,response.get_json())
            data=response.get_json();user=data[role];expected=bases[role]+('2' if index>=2 else '')
            self.assertEqual(user['email'],expected);self.assertEqual(user['display_name'],name.strip())
            self.assertEqual(user['role'],role);self.assertEqual(len(data['temporary_password']),14)
            self.assertEqual(self.client.post('/api/auth/login',json={'email':expected,'password':data['temporary_password']}).status_code,200)
            if role=='student':self.assertEqual(user['teacher_ids'],[self.admin['id']])

    def test_generated_student_login_keeps_the_creating_teacher_assignment(self):
        suffix=secrets.token_hex(6)
        response=self.client.post('/api/admin/students',headers=self.headers(self.teacher),json={'display_name':'Jan'+suffix+' Kowalski'})
        self.assertEqual(response.status_code,201,response.get_json());user=response.get_json()['student']
        self.assertEqual(user['email'],'jan'+suffix+'.k')
        self.assertEqual(user['teacher_ids'],[self.teacher['id']])

    def test_explicit_logins_are_not_replaced_or_suffixed_and_blank_names_are_rejected(self):
        for route,role in [('students','student'),('teachers','teacher')]:
            email='EXPLICIT-'+secrets.token_hex(6)+'@example.test'
            data={'display_name':'Inne Imię','email':' '+email+' '}
            first=self.client.post('/api/admin/'+route,headers=self.headers(self.admin),json=data)
            self.assertEqual(first.status_code,201,first.get_json());self.assertEqual(first.get_json()[role]['email'],email.lower())
            self.assertEqual(self.client.post('/api/admin/'+route,headers=self.headers(self.admin),json=data).status_code,400)
            for bad_name in ['', '   ', None]:
                self.assertEqual(self.client.post('/api/admin/'+route,headers=self.headers(self.admin),json={'display_name':bad_name}).status_code,400)

    def test_simultaneously_created_namesakes_get_separate_accounts(self):
        suffix=secrets.token_hex(6);name='Jan'+suffix+' Równoczesny'
        def create(role):
            with app.app_context():
                return create_user(None,name,'same-password',role=role)
        with ThreadPoolExecutor(max_workers=4) as pool:
            users=list(pool.map(create,['student','student','teacher','teacher']))
        self.assertEqual({user['email'] for user in users},{f'jan{suffix}.r',f'jan{suffix}.r2',f'jan{suffix}_rownoczesny',f'jan{suffix}_rownoczesny2'})
        self.assertEqual(len({user['id'] for user in users}),4)

    def test_compound_names_keep_the_first_letter_of_the_full_surname_and_logins_remain_globally_unique(self):
        suffix=secrets.token_hex(6);name=f'Anna{suffix} Maria Żółć-Kowalska'
        with app.app_context():
            reserved=create_user(f'anna{suffix}.z','Istniejący nauczyciel','test-password',role='teacher')
            student=create_user('',name,'test-password')
            teacher=create_user('',name,'test-password',role='teacher')
        self.assertEqual(student['email'],f'anna{suffix}.z2')
        self.assertEqual(teacher['email'],f'anna{suffix}_maria_zolc_kowalska')
        self.assertNotEqual(reserved['id'],student['id'])

    def test_teacher_can_only_list_and_claim_active_unassigned_students_without_private_account_data(self):
        with app.app_context():
            free=self.account('student');blocked=self.account('student')
            from auth_storage import execute,get_db
            execute('UPDATE users SET is_active=? WHERE id=?',(False,blocked['id']));get_db().commit()
        headers=self.headers(self.teacher)
        listing=self.client.get('/api/teacher/unassigned-students',headers=headers)
        self.assertEqual(listing.status_code,200);rows=listing.get_json()['students'];ids={row['id'] for row in rows}
        self.assertIn(free['id'],ids)
        for user in [self.student,self.other,blocked]:self.assertNotIn(user['id'],ids)
        self.assertTrue(all(set(row)=={'id','display_name','level'} for row in rows))
        route=f"/api/teacher/students/{free['id']}/assign"
        self.assertEqual(self.client.post(route,headers=self.headers(self.student),json={}).status_code,403)
        result=self.client.post(route,headers=headers,json={})
        self.assertEqual(result.status_code,200,result.get_json());self.assertEqual(result.get_json()['student']['teacher_ids'],[self.teacher['id']])
        self.assertEqual(self.client.post(route,headers=self.headers(self.other_teacher),json={}).status_code,409)
        for user in [self.other,blocked,self.admin]:
            self.assertEqual(self.client.post(f"/api/teacher/students/{user['id']}/assign",headers=headers,json={}).status_code,409)
        self.assertEqual(self.client.get('/api/teacher/unassigned-students',headers=self.headers(self.student)).status_code,403)

    def test_admin_assigns_from_teacher_list_without_removing_other_teachers(self):
        route=f"/api/admin/teachers/{self.other_teacher['id']}/students"
        body={'student_id':self.student['id']}
        self.assertEqual(self.client.post(route,headers=self.headers(self.teacher),json=body).status_code,403)
        for _ in range(2):
            result=self.client.post(route,headers=self.headers(self.admin),json=body)
            self.assertEqual(result.status_code,200,result.get_json())
            self.assertEqual(result.get_json()['student']['teacher_ids'],sorted([self.teacher['id'],self.other_teacher['id']]))
        self.assertEqual(self.client.post(route,headers=self.headers(self.admin),json={'student_id':True}).status_code,400)

    def test_bulk_assignment_is_additive_atomic_and_rejects_teacher_accounts(self):
        headers=self.headers(self.admin);route=f"/api/admin/teachers/{self.other_teacher['id']}/students"
        with app.app_context():free=self.account('student')
        for invalid in [[],[True],[free['id'],self.teacher['id']],[free['id'],-1],None]:
            self.assertEqual(self.client.post(route,headers=headers,json={'student_ids':invalid}).status_code,400)
            with app.app_context():self.assertEqual(student_teacher_ids(free['id']),[])
        data={'student_ids':[free['id'],self.student['id'],free['id']]}
        self.assertEqual(self.client.post(route,headers=self.headers(self.teacher),json=data).status_code,403)
        response=self.client.post(route,headers=headers,json=data)
        self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(len(response.get_json()['students']),2)
        with app.app_context():
            self.assertEqual(student_teacher_ids(free['id']),[self.other_teacher['id']])
            self.assertEqual(student_teacher_ids(self.student['id']),sorted([self.teacher['id'],self.other_teacher['id']]))
        for data in [{'teacher_id':self.admin['id']},{'teacher_ids':[self.admin['id']]}]:
            self.assertEqual(self.client.post('/api/admin/teachers',headers=headers,json={'display_name':'Błędne konto',**data}).status_code,400)
            self.assertEqual(self.client.patch(f"/api/admin/teachers/{self.teacher['id']}",headers=headers,json=data).status_code,400)

    def test_scoped_unassignment_preserves_other_teachers_boards_and_primary(self):
        with app.app_context():assign_student_teachers(self.student['id'],[self.teacher['id'],self.other_teacher['id']])
        headers=self.headers(self.admin);route=f"/api/admin/teachers/{self.teacher['id']}/students/{self.student['id']}"
        board=self.client.post('/api/boards',headers=headers,json={'title':'Zachowana tablica','owner_id':self.student['id']}).get_json()['board']
        self.assertEqual(self.client.delete(route,headers=self.headers(self.teacher)).status_code,403)
        result=self.client.delete(route,headers=headers);self.assertEqual(result.status_code,200,result.get_json())
        self.assertEqual(result.get_json()['student']['teacher_ids'],[self.other_teacher['id']])
        self.assertEqual(result.get_json()['student']['teacher_id'],self.other_teacher['id'])
        self.assertEqual(self.client.get('/api/boards/'+board['id'],headers=self.headers(self.other_teacher)).status_code,200)
        self.assertEqual(self.client.delete(route,headers=headers).status_code,200)
        last=f"/api/admin/teachers/{self.other_teacher['id']}/students/{self.student['id']}"
        self.assertIsNone(self.client.delete(last,headers=headers).get_json()['student']['teacher_id'])

    def test_teacher_credentials_are_encrypted_admin_only_and_copy_does_not_reset_sessions(self):
        route=f"/api/admin/teachers/{self.teacher['id']}/credentials";headers=self.headers(self.admin)
        for actor in [self.teacher,self.other_teacher,self.student]:
            self.assertEqual(self.client.get(route,headers=self.headers(actor)).status_code,403)
        self.assertEqual(self.client.get(route).status_code,401)
        result=self.client.get(route,headers=headers)
        self.assertEqual(result.status_code,200);self.assertEqual(result.get_json()['password'],'test-password')
        self.assertIn('no-store',result.headers['Cache-Control'])
        with app.app_context():
            saved=get_user_by_id(self.teacher['id'])
            self.assertNotEqual(saved['password_ciphertext'],'test-password');self.assertTrue(saved['password_ciphertext'])
        self.assertEqual(self.client.get('/api/admin/students',headers=self.headers(self.teacher)).status_code,200)
        listing=self.client.get('/api/admin/teachers',headers=headers).get_json()['teachers']
        for teacher in listing:
            for key in ['teacher_id','password','password_ciphertext','password_hash']:self.assertNotIn(key,teacher)
        reset=self.client.post(route.replace('/credentials','/password'),headers=headers,json={}).get_json()
        self.assertEqual(self.client.get(route,headers=headers).get_json()['password'],reset['temporary_password'])
        self.client.patch(f"/api/admin/teachers/{self.teacher['id']}",headers=headers,json={'password':'changed-password'})
        self.assertEqual(self.client.get(route,headers=headers).get_json()['password'],'changed-password')
        with app.app_context():
            from auth_storage import execute,get_db
            execute('UPDATE users SET password_ciphertext=NULL WHERE id=?',(self.teacher['id'],));get_db().commit()
        self.assertIsNone(self.client.get(route,headers=headers).get_json()['password'])
        self.assertEqual(self.client.get(f"/api/admin/teachers/{self.admin['id']}/credentials",headers=headers).status_code,404)

    def test_single_student_work_preview_is_scoped_to_the_current_teachers_student(self):
        for actor,student,status in [(self.teacher,self.student,200),(self.teacher,self.other,403),(self.admin,self.other,200),(self.student,self.student,403)]:
            response=self.client.get(f"/api/admin/students/{student['id']}",headers=self.headers(actor))
            self.assertEqual(response.status_code,status)
            if status==200:
                self.assertEqual(response.get_json()['student']['id'],student['id'])
                self.assertNotIn('password_hash',response.get_json()['student'])

    def test_two_teachers_cannot_claim_the_same_unassigned_student(self):
        with app.app_context():free=self.account('student')
        route=f"/api/teacher/students/{free['id']}/assign"
        def claim(teacher):
            client=app.test_client()
            return client.post(route,headers=self.headers(teacher),json={}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses=list(pool.map(claim,[self.teacher,self.other_teacher]))
        self.assertEqual(sorted(statuses),[200,409])
        with app.app_context():self.assertEqual(len(student_teacher_ids(free['id'])),1)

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
        for data in [{'is_active':False},{'full_course_access':True},{'teacher_id':self.other_teacher['id']},{'teacher_ids':[self.other_teacher['id']]},{'role':'admin'}]:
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
        for invalid in [self.other['id'],True,'2',-1]:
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

    def test_shared_student_is_visible_to_both_teachers_without_duplicating_progress_and_can_be_unassigned_independently(self):
        ah=self.headers(self.admin);path=f"/api/admin/students/{self.student['id']}"
        ids=[self.teacher['id'],self.other_teacher['id']]
        response=self.client.patch(path,headers=ah,json={'teacher_ids':ids})
        self.assertEqual(response.status_code,200,response.get_json());self.assertEqual(response.get_json()['student']['teacher_ids'],sorted(ids))
        reordered=self.client.patch(path,headers=ah,json={'teacher_ids':list(reversed(ids))}).get_json()['student']
        self.assertEqual(reordered['teacher_id'],self.teacher['id'])
        with app.app_context():
            record_progress(self.student['id'],{'task_id':'shared-task','source_id':'test','file':'one.png','result':'good','duration_seconds':12})
        board=self.client.post('/api/boards',headers=self.headers(self.teacher),json={'title':'Wspólne zajęcia','owner_id':self.student['id']}).get_json()['board']
        for teacher in [self.teacher,self.other_teacher]:
            headers=self.headers(teacher)
            students=self.client.get('/api/admin/students',headers=headers).get_json()['students']
            rows=[s for s in students if s['id']==self.student['id']];self.assertEqual(len(rows),1);self.assertEqual(rows[0]['attempts'],1)
            self.assertEqual(rows[0]['teacher_ids'],sorted(ids))
            for suffix in ['progress','review-tasks','speed-training','credentials']:
                self.assertEqual(self.client.get(path+'/'+suffix,headers=headers).status_code,200)
            self.assertEqual(self.client.get('/api/boards/'+board['id'],headers=headers).status_code,200)
            own_boards=self.client.get('/api/boards?owner_id='+str(self.student['id']),headers=headers).get_json()['boards']
            self.assertEqual([b['id'] for b in own_boards],[board['id']])
            self.assertEqual([s['id'] for s in self.client.get('/api/boards/students',headers=headers).get_json()['students']].count(self.student['id']),1)
        listed=self.client.get('/api/admin/teachers',headers=ah).get_json()['teachers']
        for key in ids:
            students=next(t for t in listed if t['id']==key)['students']
            self.assertEqual([s['id'] for s in students].count(self.student['id']),1)
        token=self.client.post(f"/api/boards/students/{self.student['id']}/access-link",headers=ah,json={}).get_json()['token']
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':[self.other_teacher['id']]}).status_code,200)
        self.assertEqual(self.client.get(path+'/progress',headers=self.headers(self.teacher)).status_code,403)
        self.assertEqual(self.client.get('/api/boards/'+board['id'],headers=self.headers(self.teacher)).status_code,403)
        self.assertEqual(self.client.get('/api/boards/'+board['id'],headers=self.headers(self.other_teacher)).status_code,200)
        self.assertEqual(self.client.get('/api/boards/'+board['id'],headers={'X-Board-Access':token}).status_code,200)
        self.assertEqual(self.client.get(path+'/progress',headers=ah).get_json()['progress'][0]['result'],'good')

    def test_shared_assignments_validate_atomically_and_cannot_be_changed_by_teachers_or_students(self):
        ah=self.headers(self.admin);path=f"/api/admin/students/{self.student['id']}"
        ids=[self.teacher['id'],self.other_teacher['id']]
        self.client.patch(path,headers=ah,json={'teacher_ids':ids})
        for value in [None,True,'1',1,{},[True],[self.other['id']],[ids[0],ids[1],-1],ids*51]:
            with self.subTest(value=value):
                self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':value}).status_code,400)
                with app.app_context():self.assertEqual(student_teacher_ids(self.student['id']),sorted(ids))
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_id':None,'teacher_ids':[]}).status_code,400)
        for actor in [self.teacher,self.other_teacher,self.student]:
            self.assertEqual(self.client.patch(path,headers=self.headers(actor),json={'teacher_ids':[]}).status_code,403)
        self.assertEqual(self.client.patch(path,json={'teacher_ids':[]}).status_code,401)
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':ids+ids}).status_code,200)
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':[]}).get_json()['student']['teacher_ids'],[])
        with app.app_context():self.assertIsNone(get_user_by_id(self.student['id'])['teacher_id'])

    def test_deleting_one_shared_teacher_preserves_the_other_teacher_student_and_boards(self):
        with app.app_context():assign_student_teachers(self.student['id'],[self.teacher['id'],self.other_teacher['id']])
        ah=self.headers(self.admin)
        board=self.client.post('/api/boards',headers=ah,json={'title':'Zachowane zajęcia','owner_id':self.student['id']}).get_json()['board']
        self.assertEqual(self.client.delete(f"/api/admin/teachers/{self.teacher['id']}",headers=ah).status_code,200)
        with app.app_context():
            self.assertEqual(student_teacher_ids(self.student['id']),[self.other_teacher['id']])
            self.assertEqual(get_user_by_id(self.student['id'])['teacher_id'],self.other_teacher['id'])
        self.assertEqual(self.client.get('/api/boards/'+board['id'],headers=self.headers(self.other_teacher)).status_code,200)
        self.assertEqual(self.client.get('/api/admin/teachers',headers=ah).status_code,200)

    def test_existing_and_shared_assignment_migration_is_idempotent_and_does_not_restore_removed_links(self):
        db=sqlite3.connect(':memory:');db.row_factory=sqlite3.Row;db.execute('PRAGMA foreign_keys=ON')
        db.executescript('''CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT,role TEXT CHECK(role IN ('admin','student','teacher')),
            teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL);
            INSERT INTO users(id,email,role) VALUES(1,'first','teacher'),(2,'second','teacher');
            INSERT INTO users VALUES(3,'student','student',1);''')
        migrate_roles(db);migrate_roles(db)
        self.assertEqual([tuple(row) for row in db.execute('SELECT * FROM student_teachers')],[(3,1)])
        db.execute('INSERT INTO student_teachers VALUES(3,2)');migrate_roles(db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM student_teachers').fetchone()[0],2)
        db.execute('UPDATE users SET teacher_id=2 WHERE id=3');db.execute('DELETE FROM student_teachers WHERE student_id=3 AND teacher_id=1')
        migrate_roles(db);self.assertEqual([tuple(row) for row in db.execute('SELECT * FROM student_teachers')],[(3,2)])
        db.execute('DELETE FROM users WHERE id=3');self.assertEqual(db.execute('SELECT COUNT(*) FROM student_teachers').fetchone()[0],0)
        self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[]);db.close()

    def test_blocked_teacher_can_remain_assigned_but_cannot_be_added_to_another_student(self):
        ah=self.headers(self.admin);path=f"/api/admin/students/{self.student['id']}"
        self.client.patch(f"/api/admin/teachers/{self.teacher['id']}",headers=ah,json={'is_active':False})
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':[self.teacher['id'],self.other_teacher['id']]}).status_code,200)
        other=f"/api/admin/students/{self.other['id']}"
        self.assertEqual(self.client.patch(other,headers=ah,json={'teacher_ids':[self.teacher['id']]}).status_code,400)
        self.assertEqual(self.client.patch(path,headers=ah,json={'teacher_ids':[self.other_teacher['id']]}).status_code,200)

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
