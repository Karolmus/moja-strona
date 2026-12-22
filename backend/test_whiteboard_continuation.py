import hashlib
from unittest import TestCase
from unittest.mock import patch

from whiteboard_materials import lesson_continuation


def imported(number, lesson=1, course='mp', section='zadania', y=None):
    file=f'{number}.png';source=f'{course}/lekcja_{lesson}/{file}'
    key=hashlib.sha256(f'{section}:{source}'.encode()).hexdigest()[:32]
    header=hashlib.sha256(f'{section}:{course}:{lesson}:{file}:title'.encode()).hexdigest()[:32]
    y=(number-1)*1000 if y is None else y
    return [{ 'id':header,'order':number*2,'object':{'type':'header','title':f'Zadanie {number}','section':section,'x':2000,'y':y,'width':1120,'height':56}},
            {'id':key,'order':number*2+1,'object':{'type':'image','groupId':header,'x':2000,'y':y+70,'width':1120,'height':300}}],{key:source}


class ContinuationTests(TestCase):
    def setUp(self):
        self.records={};self.sources={}
        for number in range(1,11):self.add(number)
        self.tasks=patch('whiteboard_materials.lesson_selection',side_effect=lambda course,lesson,section:
            [{'file':f'{n}.png','label':str(n)} for n in range(1,11)])
        self.tasks.start();self.addCleanup(self.tasks.stop)
        self.catalog=patch('whiteboard_materials.course_catalog',return_value=[{'course':'mp','number':2,'sections':['zadania']}])
        self.catalog.start();self.addCleanup(self.catalog.stop)

    def add(self,number,**kwargs):
        rows,sources=imported(number,**kwargs);self.records.update({row['id']:row for row in rows});self.sources.update(sources)

    def note(self,y,x=2200,order=100):
        self.records[str(order)]={'id':str(order),'order':order,'object':{'type':'pen','x':x,'y':y,'points':[0,0,20,20]}}

    def proposal(self):return lesson_continuation(self.records,self.sources,'mp')

    def test_notes_at_task_seven_propose_eight_even_when_entire_lesson_was_imported(self):
        self.note(6500);proposal=self.proposal()
        self.assertEqual((proposal['lesson'],proposal['file'],proposal['worked_title']),(1,'8.png','Zadanie 7'))
        self.assertIn('Lekcja 1',proposal['homework'])

    def test_notes_below_last_task_propose_next_lesson(self):
        self.note(9500);proposal=self.proposal()
        self.assertEqual((proposal['lesson'],proposal['section'],proposal['file']),(2,'zadania','1.png'))
        self.assertIn('Lekcja 1',proposal['homework'])

    def test_imports_alone_do_not_count_as_completed(self):
        proposal=self.proposal();self.assertEqual(proposal['file'],'1.png');self.assertIsNone(proposal['worked_title'])

    def test_latest_notes_take_precedence_and_unrelated_areas_are_ignored(self):
        self.note(8500,order=100);self.note(6500,x=3400,order=101);self.note(9500,x=6000,order=102)
        self.assertEqual(self.proposal()['file'],'8.png')

    def test_other_course_notes_do_not_advance_the_requested_course(self):
        self.note(6500);self.add(1,course='eo',y=11000);self.note(11500,order=101)
        self.assertEqual(self.proposal()['file'],'8.png')

    def test_subtask_order_comes_from_catalog_not_arithmetic_on_labels(self):
        self.tasks.stop()
        with patch('whiteboard_materials.lesson_selection',return_value=[{'file':'7.png','label':'7.1'},{'file':'8.png','label':'7.2'}]):
            self.note(6500);self.assertEqual(self.proposal()['label'],'7.2')

    def test_no_following_lesson_does_not_invent_one(self):
        self.note(9500)
        with patch('whiteboard_materials.course_catalog',return_value=[]):self.assertIsNone(self.proposal()['file'])

    def test_completed_homework_is_not_proposed_again(self):
        self.add(9,section='praca_domowa',y=11000);self.add(10,section='praca_domowa',y=12000);self.note(12500)
        self.assertEqual(self.proposal()['homework'],'')


class ContinuationRouteTests(TestCase):
    def setUp(self):
        import test_whiteboard as fixtures
        self.fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');self.fixture.setUp()
        self.client=self.fixture.client;self.admin=self.fixture.admin;self.path=self.fixture.own_board()

    def tearDown(self):self.fixture.tearDown()

    def test_all_calculator_modes_keep_the_same_saved_dimensions(self):
        for mode in ['arithmetic','binomial','newton','bernoulli','compound','quadratic']:
            value={'type':'calculator','mode':mode,'x':100,'y':100,'width':300,'height':340,'color':'#202631','stroke':1}
            result=self.client.post(self.path+'/objects',headers=self.admin,json=self.fixture.change(value))
            self.assertEqual(result.status_code,200,result.get_json())
            saved=result.get_json()['change']['object'];self.assertEqual((saved['width'],saved['height']),(248,362))

    def import_lesson(self):
        tasks=self.client.get('/api/boards/lessons/tasks?course=mp&lesson=10&section=zadania',headers=self.admin).get_json()['tasks']
        response=self.client.post(self.path+'/lessons',headers=self.admin,json={'course':'mp','lesson':10,'section':'zadania'})
        self.assertEqual(response.status_code,200,response.get_json())
        return tasks,response.get_json()['changes']

    def test_previous_board_notes_choose_the_actual_next_task_without_changing_content(self):
        tasks,changes=self.import_lesson();headers=[row for row in changes if row['object']['type']=='header']
        seventh=headers[6]['object'];note={**self.fixture.value(),'x':seventh['x'],'y':seventh['y']+100}
        response=self.client.post(self.path+'/objects',headers=self.admin,json=self.fixture.change(note));self.assertEqual(response.status_code,200)
        current=self.fixture.own_board()
        hint=self.client.get(current+'/last-lesson-task?course=mp',headers=self.admin).get_json()['task']
        self.assertEqual((hint['suggestion']['lesson'],hint['suggestion']['file']),(10,tasks[7]['file']))
        self.assertEqual(self.client.get(current,headers=self.admin).get_json()['changes'],[])

    def test_work_under_final_task_proposes_next_lesson_and_homework_remains_a_draft(self):
        _,changes=self.import_lesson();last=[row['object'] for row in changes if row['object']['type']=='header'][-1]
        self.client.post(self.path+'/objects',headers=self.admin,json=self.fixture.change({**self.fixture.value(),'x':last['x'],'y':last['y']+400}))
        proposal=self.client.get(self.path+'/last-lesson-task?course=mp',headers=self.admin).get_json()['task']['suggestion']
        self.assertEqual(proposal['lesson'],11)
        response=self.client.get(self.path+'/homework-suggestion',headers=self.admin)
        self.assertEqual(response.status_code,200,response.get_json());self.assertIn('Lekcja 10',response.get_json()['suggestion'])
        self.assertEqual(self.client.get(self.path+'/info',headers=self.admin).get_json()['board']['homework'],'')
        self.assertEqual(self.client.get(self.path+'/homework-suggestion',headers=self.fixture.student).status_code,403)
        self.assertEqual(self.client.get(self.path+'/homework-suggestion').status_code,401)

    def test_auto_course_follows_actual_notes_and_reuses_the_same_board_read(self):
        _,changes=self.import_lesson();header=[row['object'] for row in changes if row['object']['type']=='header'][0]
        self.client.post(self.path+'/objects',headers=self.admin,json=self.fixture.change({**self.fixture.value(),'x':header['x'],'y':header['y']+100}))
        eo=self.client.post(self.path+'/lessons',headers=self.admin,json={'course':'eo','lesson':1,'from_file':'1.png','to_file':'1.png'})
        self.assertEqual(eo.status_code,200,eo.get_json())
        from whiteboard_storage import board_records
        with patch('whiteboard_materials.board_records',wraps=board_records) as read:
            result=self.client.get(self.path+'/last-lesson-task?course=auto',headers=self.admin).get_json()['task']
            self.assertEqual(result['course'],'mp');self.assertEqual(read.call_count,1)
