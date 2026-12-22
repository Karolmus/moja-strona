"""Only teacher-selected lesson and exam images are exposed through a student's board."""
import hashlib
import json
import math
from pathlib import Path
import re

from PIL import Image
from auth_storage import execute, get_db, progress_for_user, review_tasks_for_user
from whiteboard_storage import BoardError, MAX_OBJECTS, BOARD_WIDTH, board_by_id, board_records, object_bounds, save_object, number as checked_number
from whiteboard_exams import exam_catalog

ROOT = Path(__file__).resolve().parents[1] / "zadania" / "kurs"
EXAM_ROOT = ROOT.parent
SECTIONS = {"zadania", "praca_domowa", "zadania_powtorkowe"}
GRID_SIZE = 28
TASK_WIDTH = 40 * GRID_SIZE
TASK_GAP = 18 * GRID_SIZE


def asset_file(source):
    if not isinstance(source,str):
        raise BoardError("Nieprawidłowy materiał.")
    exam=source.startswith('exams/')
    pattern=r"exams/(?:mp|mr|eo)/\d{4}/[\w-]+/[\w. -]+\.(?:png|webp|jpg|jpeg)" if exam else r"(?:mp|eo)/lekcja_\d+/[\w. -]+\.(?:png|webp|jpg|jpeg)"
    if not re.fullmatch(pattern,source):
        raise BoardError("Nieprawidłowy materiał.")
    root=EXAM_ROOT if exam else ROOT
    path = (root/(source.removeprefix('exams/') if exam else source)).resolve()
    if exam and path.is_relative_to(root.resolve()) and path.with_suffix('.webp').is_file():
        path=path.with_suffix('.webp').resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise BoardError("Nie znaleziono materiału.",404)
    return path


def exam_tasks(source):
    if not isinstance(source,str):raise BoardError('Wybierz arkusz.')
    entry=next((entry for entry in exam_catalog() if entry['id']==source),None)
    if not entry:raise BoardError('Nie znaleziono arkusza.',404)
    try:
        tasks=json.loads((EXAM_ROOT.parent/source).read_text(encoding='utf-8'))
    except (OSError,ValueError):
        raise BoardError('Nie udało się odczytać arkusza.',404) from None
    if not isinstance(tasks,list) or any(not isinstance(task,dict) or not isinstance(task.get('file'),str) for task in tasks):
        raise BoardError('Nieprawidłowe zadania arkusza.')
    return entry,tasks


def exam_selection(source):
    _,tasks=exam_tasks(source)
    return [{'file':task['file'],'label':'Zadanie '+task['file'].split('_',1)[0]} for task in tasks]


def import_exam(board_id,data):
    if not isinstance(data,dict):raise BoardError('Wybierz arkusz.')
    entry,tasks=exam_tasks(data.get('source_id'))
    if data.get('from_file') is not None or data.get('to_file') is not None:
        files=[task['file'] for task in tasks]
        if data.get('from_file') not in files or data.get('to_file') not in files:
            raise BoardError('Wybierz zakres zadań.')
        start,end=files.index(data['from_file']),files.index(data['to_file'])
        if start>end:raise BoardError('Koniec zakresu nie może poprzedzać początku.')
        tasks=tasks[start:end+1]
    course=Path(entry['id']).parts[1]
    prepared=[(course,entry['year'],'egzaminy',{
        **task,'title':f"Zadanie {task['file'].split('_',1)[0]} · {entry['detail']}",
    }) for task in tasks]
    return append_tasks(board_id,prepared,data.get('at'),exam_source=entry['id'])


def lesson_tasks(course,number):
    if course not in {"mp","eo"} or isinstance(number,bool) or not isinstance(number,int) or not 1<=number<=100:
        raise BoardError("Wybierz lekcję.")
    for path in sorted((ROOT/course/f"lekcja_{number}").glob("*.json")):
        try:
            tasks=json.loads(path.read_text(encoding="utf-8"))
            if isinstance(tasks,list):
                return tasks
        except (OSError,ValueError):
            continue
    raise BoardError("Nie znaleziono lekcji.",404)


def course_catalog():
    result=[]
    for course in ["mp","eo"]:
        for path in sorted((ROOT/course).glob("lekcja_*")):
            match=re.fullmatch(r"lekcja_(\d+)",path.name)
            if not match:
                continue
            number=int(match[1])
            try:
                tasks=lesson_tasks(course,number)
                sections={task.get("coursePart") or task.get("section") or "zadania" for task in tasks if isinstance(task,dict)}
                result.append({"course":course,"number":number,"title":str(tasks[0].get("topic") or "").capitalize() if tasks else "",
                               "sections":sorted(sections & SECTIONS)})
            except BoardError:
                continue
    return sorted(result,key=lambda item:(item["course"],item["number"]))


def import_lesson(board_id,data):
    if not isinstance(data,dict):
        raise BoardError("Wybierz lekcję.")
    course,number,section=data.get("course"),data.get("lesson"),data.get("section","zadania")
    if not isinstance(course,str) or not isinstance(section,str) or section not in SECTIONS:
        raise BoardError("Nieprawidłowa część lekcji.")
    tasks=[t for t in lesson_tasks(course,number) if isinstance(t,dict) and (t.get("coursePart") or t.get("section") or "zadania")==section]
    if data.get('from_file') is not None or data.get('to_file') is not None:
        files=[task.get('file') for task in tasks]
        if data.get('from_file') not in files or data.get('to_file') not in files:
            raise BoardError('Wybierz zakres zadań.')
        start,end=files.index(data['from_file']),files.index(data['to_file'])
        if start>end:raise BoardError('Koniec zakresu nie może poprzedzać początku.')
        tasks=tasks[start:end+1]
    return append_tasks(board_id,[(course,number,section,task) for task in tasks],data.get("at"),update_title=True)


def lesson_board_title(board_id):
    records=[row['object'] for row in board_records(board_id) if row['object']]
    sources={row['id']:row['source_path'] for row in execute('SELECT id,source_path FROM wb_assets WHERE board_id=?',(board_id,))}
    lessons=set()
    for value in records:
        match=re.match(r'(mp|eo)/lekcja_(\d+)/',sources.get(value.get('imageId'),'') or '')
        if match:lessons.add((match[1],int(match[2])))
    headers={value.get('groupId') for value in records if value['type']=='header'}
    titles=[]
    for course,number in sorted(lessons):
        tasks=[task for task in lesson_tasks(course,number) if isinstance(task,dict)]
        sections={task.get('coursePart') or task.get('section') or 'zadania' for task in tasks}
        full=False
        for section in sections:
            expected={hashlib.sha256(f"{section}:{course}:{number}:{task.get('file')}:title".encode()).hexdigest()[:32]
                      for task in tasks if (task.get('coursePart') or task.get('section') or 'zadania')==section}
            if expected and expected<=headers:full=True
        topic=str(tasks[0].get('topic') or f'Lekcja {number}').capitalize()
        prefix=f'{course.upper()} · ' if len({key[0] for key in lessons})>1 else ''
        titles.append(f'{prefix}{topic}'+('' if full else ' - kontynuacja'))
    return '; '.join(titles)[:500]


def lesson_selection(course,lesson,section):
    if section not in SECTIONS:raise BoardError('Wybierz część lekcji.')
    return [{'file':task['file'],'label':str(task.get('taskNumber') or task.get('title') or task['file'])}
            for task in lesson_tasks(course,lesson) if isinstance(task,dict) and task.get('file')
            and (task.get('coursePart') or task.get('section') or 'zadania')==section]


def lesson_continuation(records, sources, course):
    groups=[];images_by_group={}
    for row in records.values():
        value=row['object']
        if value and row['id'] in sources:images_by_group.setdefault(value.get('groupId'),[]).append(row)
    for row in records.values():
        value=row['object']
        if not value or value['type']!='header':continue
        images=images_by_group.get(row['id'],[])
        if not images:continue
        main=next((item for item in images if re.fullmatch(r'(mp|eo)/lekcja_\d+/.+',sources[item['id']]) and
            any(hashlib.sha256(f'{part}:{sources[item["id"]]}'.encode()).hexdigest()[:32]==item['id'] for part in SECTIONS)),None)
        match=re.fullmatch(r'(mp|eo)/lekcja_(\d+)/(.+)',sources[main['id']]) if main else None
        bounds=object_bounds(value)
        groups.append({'row':row,'bounds':bounds,'match':match,'section':value.get('section')})
    relevant=[group for group in groups if group['match'] and group['match'][1]==course]
    if not relevant:return None
    worked=[]
    # Imported images are not evidence of work. Associate notes with the preceding task in their column.
    for row in records.values():
        value=row['object']
        if not value or value['type'] not in {'pen','line','arrow','text','formula','diagram','rect','ellipse'}:continue
        left,top,right,bottom=object_bounds(value);x=(left+right)/2;y=(top+bottom)/2
        nearby=[group for group in groups if group['bounds'][1]<=y and
                group['bounds'][0]-TASK_WIDTH*.75<=x<=group['bounds'][2]+TASK_WIDTH*.75]
        if not nearby:continue
        group=max(nearby,key=lambda item:item['bounds'][1])
        if group in relevant and row['order']>group['row']['order']:worked.append((row['order'],group))
    group=max(worked,key=lambda item:item[0])[1] if worked else min(relevant,key=lambda item:item['row']['order'])
    match=group['match'];lesson=int(match[2]);section=group['section'];file=match[3]
    tasks=lesson_selection(course,lesson,section)
    index=next((i for i,task in enumerate(tasks) if task['file']==file),None)
    if index is None:return None
    completed=bool(worked);next_index=index+int(completed)
    proposal={'course':course,'lesson':lesson,'section':section,'worked_title':group['row']['object']['title'] if completed else None,
              'worked_order':max((item[0] for item in worked),default=group['row']['order']),'homework':''}
    homework=lesson_selection(course,lesson,'praca_domowa')
    homework_files=[task['file'] for task in homework]
    solved=[homework_files.index(item['match'][3]) for _,item in worked if int(item['match'][2])==lesson and
            item['section']=='praca_domowa' and item['match'][3] in homework_files]
    start=max(solved,default=-1)+1
    if start<len(homework):proposal['homework']=f"{course.upper()} · Lekcja {lesson} · praca domowa: {homework[start]['label']}–{homework[-1]['label']}"
    if next_index>=len(tasks):
        following=next((item for item in course_catalog() if item['course']==course and item['number']>lesson and 'zadania' in item['sections']),None)
        if not following:return {**proposal,'file':None,'label':None}
        proposal.update(lesson=following['number'],section='zadania')
        tasks=lesson_selection(course,proposal['lesson'],'zadania');next_index=0
    if not tasks:return None
    proposal.update(file=tasks[next_index]['file'],label=tasks[next_index]['label'])
    return proposal


def last_lesson_task(board,course,cache=None):
    if course not in {'mp','eo','auto'}:raise BoardError('Wybierz kurs.')
    if board['owner_id'] is None:return None
    if cache is None:cache={}
    if course=='auto':
        history=[item for code in ['mp','eo'] if (item:=last_lesson_task(board,code,cache))]
        return max(history,key=lambda item:(item['created_at'],bool((item.get('suggestion') or {}).get('worked_title')),
                   (item.get('suggestion') or {}).get('worked_order',item['order']))) if history else None
    # Read only boards with live course images; drawing edits never change insertion order.
    candidates=execute('''SELECT b.id,b.title,b.created_at FROM wb_boards b
        WHERE b.owner_id=? AND (b.created_at<? OR (b.created_at=? AND b.id<=?)) AND EXISTS (
            SELECT 1 FROM wb_image_refs r JOIN wb_assets a ON a.board_id=r.board_id AND a.id=r.image_id
            WHERE r.board_id=b.id AND a.source_path LIKE ?)
        ORDER BY b.created_at DESC,b.id DESC''',
        (board['owner_id'],board['created_at'],board['created_at'],board['id'],course+'/lekcja_%')).fetchall()
    for room in candidates:
        if room['id'] not in cache:
            sources={row['object_id']:row['source_path'] for row in execute('''
                SELECT r.object_id,a.source_path FROM wb_image_refs r
                JOIN wb_assets a ON a.board_id=r.board_id AND a.id=r.image_id
                WHERE r.board_id=?''',(room['id'],))}
            cache[room['id']]=(sources,{row['id']:row for row in board_records(room['id'])})
        sources,records=cache[room['id']]
        for row in sorted((row for key,row in records.items() if key in sources and row['object']),key=lambda row:row['order'],reverse=True):
            source=sources[row['id']]
            match=re.fullmatch(r'(mp|eo)/lekcja_(\d+)/(.+)',source)
            if not match or match[1]!=course:continue
            section=next((part for part in sorted(SECTIONS) if hashlib.sha256(f'{part}:{source}'.encode()).hexdigest()[:32]==row['id']),None)
            if section is None:continue
            lesson=int(match[2]);file=match[3]
            title_id=hashlib.sha256(f'{section}:{course}:{lesson}:{file}:title'.encode()).hexdigest()[:32]
            header=records.get(title_id,{}).get('object') or {}
            title=header.get('title')
            if not title:
                try:title=next((task.get('title') for task in lesson_tasks(course,lesson) if task.get('file')==file),None)
                except BoardError:pass
            return {'course':course,'lesson':lesson,'section':section,'file':file,
                    'title':title or f'Lekcja {lesson} - {file.rsplit(".",1)[0]}','topic':header.get('topic',''),
                    'board_id':room['id'],'board_title':room['title'],'created_at':room['created_at'],
                    'order':row['order'],'suggestion':lesson_continuation(records,sources,course)}
    return None


def homework_suggestion(board):
    if board['owner_id'] is None:return ''
    last=last_lesson_task(board,'auto')
    if not last:return ''
    proposal=last.get('suggestion') or {}
    if 'homework' in proposal:return proposal['homework']
    tasks=lesson_selection(last['course'],last['lesson'],'praca_domowa')
    if not tasks:return ''
    return f"{last['course'].upper()} · Lekcja {last['lesson']} · praca domowa: {tasks[0]['label']}–{tasks[-1]['label']}"


def student_tasks(board_id,kind):
    if not isinstance(kind,str) or kind not in {"review","incorrect"}:
        raise BoardError("Wybierz rodzaj zadań.")
    owner=board_by_id(board_id)["owner_id"]
    if owner is None:
        return []
    rows=review_tasks_for_user(owner) if kind=="review" else progress_for_user(owner)
    rows.sort(key=lambda row:(row.get("created_at") or "",row.get("id",0)),reverse=True)
    seen=set();result=[];manifests={}
    for row in rows:
        source,file=row.get("source_id"),row.get("file")
        key=(source,file)
        if key in seen:continue
        seen.add(key)
        if kind=="incorrect":
            if row.get("teacher_review_pending"):continue
            wrong=row.get("result")=="bad" or row.get("result")=="medium" and row.get("earned_points") is not None and row.get("max_points") is not None and row["earned_points"]<row["max_points"]
            if not wrong:continue
        match=re.fullmatch(r"zadania/kurs/(mp|eo)/lekcja_(\d+)/[\w.-]+\.json",source or "")
        if not match:continue
        course,lesson=match[1],int(match[2])
        if source not in manifests:manifests[source]=lesson_tasks(course,lesson)
        task=next((task for task in manifests[source] if isinstance(task,dict) and task.get("file")==file and (task.get("coursePart") or task.get("section"))=="praca_domowa"),None)
        if not task:continue
        files=list(dict.fromkeys(name for name in [task.get("contextFile"),file] if name))
        result.append({"id":hashlib.sha256(f"{source}:{file}".encode()).hexdigest()[:32],
                       "course":course,"lesson":lesson,"section":"praca_domowa","task":task,
                       "images":[f"/api/course-assets/{course}/lekcja_{lesson}/{name}" for name in files]})
    return result


def import_student_tasks(board_id,data):
    if not isinstance(data,dict):raise BoardError("Wybierz zadania.")
    ids=data.get("task_ids")
    if not isinstance(ids,list) or not 1<=len(ids)<=100 or any(not isinstance(key,str) for key in ids):
        raise BoardError("Wybierz od 1 do 100 zadań.")
    available={entry["id"]:entry for entry in student_tasks(board_id,data.get("kind"))}
    if any(key not in available for key in ids):raise BoardError("Lista zadań uległa zmianie. Odśwież podgląd.",409)
    chosen=[available[key] for key in dict.fromkeys(ids)]
    return append_tasks(board_id,[(entry["course"],entry["lesson"],entry["section"],entry["task"]) for entry in chosen],data.get("at"))


def append_tasks(board_id,tasks,at=None,update_title=False,exam_source=None):
    board=board_by_id(board_id)
    current=board_records(board_id)
    existing={row["id"] for row in current}
    bottom=0;occupied=False
    for row in current:
        if row["object"]:
            occupied=True
            value=row["object"]
            ys=value.get("points",[])[1::2]
            height=value.get('fontSize',24)*1.25*len(value.get('text','').split('\n')) if value['type']=='text' else value.get('height',max(ys,default=0))+value.get('stroke',0)/2
            bottom=max(bottom,value.get("y",0)+height)
    x=(BOARD_WIDTH-TASK_WIDTH)/2;y=math.ceil((bottom+TASK_GAP)/GRID_SIZE)*GRID_SIZE if occupied else 0
    if at is not None:
        if not isinstance(at,dict):raise BoardError("Nieprawidłowy punkt wstawienia.")
        x=checked_number(at.get("x"));y=checked_number(at.get("y"))
        if x<0 or x+TASK_WIDTH>BOARD_WIDTH or y<0:raise BoardError('Punkt wstawienia musi mieścić się w granicach tablicy.')
    planned=[]
    for course,number,section,task in tasks:
        scope=f"exam:{exam_source}" if exam_source else f"{section}:{course}:{number}"
        title_id=hashlib.sha256(f"{scope}:{task.get('file')}:title".encode()).hexdigest()[:32]
        if title_id in existing:continue
        files=list(dict.fromkeys(name for name in [task.get("contextFile"),task.get("file")] if name))
        entries=[]
        for filename in files:
            source=f"exams/{Path(exam_source).parent.relative_to('zadania')}/{filename}" if exam_source else f"{course}/lekcja_{number}/{filename}"
            path=asset_file(source)
            with Image.open(path) as image:
                width,height=image.size
            image_id=hashlib.sha256(source.encode()).hexdigest()[:32]
            if filename==task.get('file'):
                identity=f"{scope}:{source}" if exam_source else f"{section}:{source}"
            else:
                identity=f"{scope}:{task.get('file')}:context:{source}"
            object_id=hashlib.sha256(identity.encode()).hexdigest()[:32]
            if object_id not in existing:
                entries.append((object_id,image_id,source,width,height))
                existing.add(object_id)
        if not entries:
            continue
        if title_id not in existing:
            planned.append((title_id,{"type":"header","x":x,"y":y,"width":TASK_WIDTH,"height":56,
                "title":str(task.get("title") or f"Zadanie {task.get('taskNumber','')}")[:200],"topic":str(task.get("topic") or "")[:200],
                "maxPoints":task.get("maxPoints",0),"section":section,"course":course,"color":"#263747","stroke":1},None))
            planned[-1][1]['groupId']=title_id
            y+=70
        for object_id,image_id,source,width,height in entries:
            display_width=TASK_WIDTH
            display_height=round(height*display_width/width,2)
            planned.append((object_id,{"type":"image","imageId":image_id,"groupId":title_id,"x":x,"y":y,"width":display_width,"height":display_height},source))
            y+=display_height+GRID_SIZE
        y=round(y+TASK_GAP-GRID_SIZE,2)
    if len(current)+len(planned)>MAX_OBJECTS or board["revision"]+len(planned)>200000 or y>99000:
        raise BoardError("Brak miejsca na wybrane zadania. Utwórz nową tablicę.",409)
    # Preflight all files before writing; asset references preserve the original bytes.
    changes=[]
    try:
        for object_id,value,source in planned:
            if source:
                execute("INSERT INTO wb_assets(board_id,id,source_path) VALUES(?,?,?) ON CONFLICT(board_id,id) DO NOTHING",
                        (board_id,value["imageId"],source))
            changes.append(save_object(board_id,{"id":object_id,"op_id":object_id,"expected_version":0,"object":value},commit=False))
        if update_title and changes:
            title=lesson_board_title(board_id)
            if title:execute('UPDATE wb_boards SET title=? WHERE id=?',(title,board_id))
        get_db().commit()
    except Exception:
        get_db().rollback()
        raise
    result={"changes":changes,"count":sum(value["type"]=="image" for _,value,_ in planned)}
    if update_title and changes:result['board']=board_by_id(board_id)
    return result
