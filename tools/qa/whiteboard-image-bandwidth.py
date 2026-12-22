"""Measure binary image reads on an isolated local test database, not production bills."""
import json
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
import test_whiteboard as fixtures
import whiteboard
from test_security import app


def measure():
    fixture=fixtures.WhiteboardTests('test_incremental_sync_and_persistent_snapshot');fixture.setUp()
    cache=app.extensions['whiteboard_image_cache'];cache.clear()
    try:
        path=fixture.own_board();raw=fixture.image(large=True)
        uploaded=fixture.client.post(path+'/images',headers=fixture.student,data=raw).get_json()
        path+='/images/'+uploaded['image_id'];cache.clear()
        transferred=0;reads=0;original=whiteboard.execute
        class Cursor:
            def __init__(self,cursor):self.cursor=cursor
            def fetchone(self):
                nonlocal transferred,reads
                row=self.cursor.fetchone()
                if row is not None and 'data' in row.keys():transferred+=len(row['data']);reads+=1
                return row
        def traced(sql,values=()):return Cursor(original(sql,values))
        with patch.object(whiteboard,'execute',side_effect=traced):
            etag=None
            for index in range(60):
                headers=dict(fixture.admin if index%2 else fixture.student)
                if 20<=index<40:headers['If-None-Match']=etag
                response=(fixture.client.head if index>=40 else fixture.client.get)(path,headers=headers)
                expected=304 if 20<=index<40 else 200
                assert response.status_code==expected,response.status_code
                assert response.data==(raw if index<20 else b'')
                etag=response.headers['ETag']
        previous=60*len(raw)
        return {'requests':60,'full_image_responses':20,'not_modified_responses':20,'head_responses':20,
                'image_bytes':len(raw),'previous_binary_reads':60,'optimized_binary_reads':reads,
                'previous_image_payload_bytes':previous,'optimized_image_payload_bytes':transferred,
                'image_payload_reduction_percent':round(100*(1-transferred/previous),1),'cache':cache.usage(),
                'note':'Local test only. Binary image payload, excluding SQL/TLS overhead and other traffic; not a Neon billing forecast.'}
    finally:cache.clear();fixture.tearDown()


if __name__=='__main__':print(json.dumps(measure(),indent=2))
