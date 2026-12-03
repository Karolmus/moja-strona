"""Teacher-confirmed exam completion, kept separate from scored student answers."""

import json
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

from auth_storage import execute, get_db, now_iso
from whiteboard_storage import BoardError, board_by_id

ROOT = Path(__file__).resolve().parents[1]
LEVELS = {'matura_podstawowa':'Matura podstawowa', 'matura_rozszerzona':'Matura rozszerzona', 'egzamin_osmoklasisty':'Egzamin ósmoklasisty'}
MONTHS = {'maj':'maj', 'czerwiec':'czerwiec', 'sierpien':'sierpień', 'lipiec':'lipiec', 'wrzesien':'wrzesień', 'kwiecien':'kwiecień'}


@lru_cache(maxsize=1)
def exam_catalog():
    index = json.loads((ROOT/'zadania/tag-index.json').read_text(encoding='utf-8'))
    result = []
    for level, tags in index['levels'].items():
        if level not in LEVELS:
            continue
        for source in sorted({source for tag in tags.values() for source in tag['sources']}):
            path = Path(source)
            resolved=(ROOT/path).resolve()
            if len(path.parts)!=5 or path.parts[0]!='zadania' or path.parts[1] not in {'mp','mr','eo'} or not path.parts[2].isdigit() or '..' in path.parts or not resolved.is_relative_to((ROOT/'zadania').resolve()) or not resolved.is_file():
                continue
            year, session = path.parts[2:4]
            month = session.split('_')[0]
            detail = f'{year} · {MONTHS.get(month,month)}'
            if 'dodatkowy' in session:detail += ' · dodatkowy'
            if 'poprawkowy' in session:detail += ' · poprawkowy'
            if '_f' in session and level!='egzamin_osmoklasisty':detail += ' · Formuła '+session.rsplit('_f',1)[1]
            result.append({'id':source,'level':level,'label':LEVELS[level]+' · '+detail,'detail':detail,'year':int(year)})
    return tuple(sorted(result,key=lambda row:(row['level'],-row['year'],row['id'])))


def completed_exams(student_id, board_id=None):
    values = [student_id]
    where = 'c.student_id=? AND b.owner_id=c.student_id'
    if board_id:
        where += ' AND c.board_id=?'
        values.append(board_id)
    rows = execute(f'''SELECT c.source_id,c.board_id,c.completed_on,b.title AS board_title
        FROM wb_exam_completions c JOIN wb_boards b ON b.id=c.board_id WHERE {where}
        ORDER BY c.completed_on DESC,c.marked_at DESC''',tuple(values)).fetchall()
    catalog = {row['id']:row for row in exam_catalog()}
    return [{**dict(row),'label':catalog.get(row['source_id'],{}).get('label',row['source_id'])} for row in rows]


def mark_completed_exam(board_id, teacher_id, data, remove=False):
    if not isinstance(data,dict) or not isinstance(data.get('source_id'),str):raise BoardError('Wybierz arkusz.')
    source = data['source_id']
    if source not in {row['id'] for row in exam_catalog()}:raise BoardError('Nie znaleziono arkusza.',404)
    board = board_by_id(board_id)
    if not remove:
        raw = data.get('completed_on')
        try:
            if not isinstance(raw,str) or len(raw)!=10:raise ValueError()
            when = date.fromisoformat(raw)
            if when.isoformat()!=raw or when>datetime.now(ZoneInfo('Europe/Warsaw')).date() or when.year<2000:raise ValueError()
        except ValueError:raise BoardError('Podaj prawidłową datę wykonania arkusza.') from None
    db = get_db()
    try:
        if remove:
            execute('DELETE FROM wb_exam_completions WHERE student_id=? AND source_id=? AND board_id=?',(board['owner_id'],source,board_id))
        else:
            execute('''INSERT INTO wb_exam_completions(student_id,source_id,board_id,completed_on,marked_by,marked_at)
                VALUES(?,?,?,?,?,?) ON CONFLICT(student_id,source_id) DO UPDATE SET
                board_id=excluded.board_id,completed_on=excluded.completed_on,marked_by=excluded.marked_by,marked_at=excluded.marked_at''',
                (board['owner_id'],source,board_id,when.isoformat(),teacher_id,now_iso()))
        db.commit()
    except Exception:
        db.rollback()
        raise
    return completed_exams(board['owner_id'],board_id)
