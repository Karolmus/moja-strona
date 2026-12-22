"""Compare actual SQL drawing payloads, not estimated production network bills."""

import hashlib
import json
import math
from pathlib import Path
import random
import sqlite3
import sys
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
import test_whiteboard as fixtures
import whiteboard_storage as storage
from test_security import TEST_DB


def measure(legacy,count=1800):
    fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');fixture.setUp()
    original=storage.execute;written=0;rng=random.Random(42)
    def execute(sql,values=()):
        nonlocal written
        if sql.lstrip().startswith('INSERT INTO wb_chunks'):written+=len(values[2])
        return original(sql,values)
    bucket=(lambda key:hashlib.sha256(key.encode()).digest()[0]) if legacy else storage.object_bucket
    try:
        with patch.object(storage,'execute',side_effect=execute),patch.object(storage,'object_bucket',side_effect=bucket):
            for index in range(count):
                points=[coordinate for step in range(28) for coordinate in (round(step*1.4+rng.uniform(-.3,.3),2),round(math.sin(step/5+index)*5+rng.uniform(-.3,.3),2))]
                value={**fixture.value(),'x':100+(index%30)*40,'y':100+(index//30)*12,'smooth':True,'points':points}
                response=fixture.post(fixture.change(value,hashlib.sha256(f'bandwidth-{index}'.encode()).hexdigest()[:32]))
                assert response.status_code==200,response.get_json()
        with sqlite3.connect(TEST_DB) as db:
            stored,objects=db.execute('SELECT storage_bytes,object_count FROM wb_boards WHERE id=?',(fixture.board['id'],)).fetchone()
        assert objects==count
        return {'objects':count,'drawing_sql_payload_bytes':written,'stored_drawing_bytes':stored}
    finally:fixture.tearDown()


if __name__=='__main__':
    old=measure(True);new=measure(False)
    print(json.dumps({'previous':old,'optimized':new,'drawing_payload_reduction_percent':round(100*(1-new['drawing_sql_payload_bytes']/old['drawing_sql_payload_bytes']),1),
                      'note':'Disposable SQLite test database; SQL drawing payload only. PostgreSQL/TLS overhead and actual Render billing are not included.'},indent=2))
