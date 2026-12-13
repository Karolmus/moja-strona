"""Measure compressed response bytes against legacy collaboration, using a disposable test DB."""

import json
import math
from pathlib import Path
import random
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
from test_whiteboard import WhiteboardTests


def main():
    fixture=WhiteboardTests('test_dense_live_ink_preserves_pressure_without_persisting_preview_data')
    fixture.setUp()
    try:
        client=fixture.client;path=fixture.own_board()
        rng=random.Random(42);points=[];pressures=[];x=y=0
        for i in range(512):
            x+=1.3+rng.uniform(-1,1);y+=math.sin(i/11)*1.5+rng.uniform(-.6,.6)
            points.extend([round(x,2),round(y,2)])
            pressures.append(round(.55+.25*math.sin(i/17)+rng.uniform(-.03,.03),2))
        sender={'client_id':'bandwidth-teacher-001','sequence':1,'pointer':{'x':10,'y':20,'tool':'pen','color':'#202631','drawing':False},
                'draft':{'id':'bandwidth-stroke-001','complete':True,'object':{**fixture.value(),'smooth':True,'pressure':True,
                    'points':points,'pressures':pressures}}}
        reader={'client_id':'bandwidth-student-001','sequence':1};headers={**fixture.student,'Accept-Encoding':'gzip'}
        known={};totals={name:[0,0] for name in ['stationary','hover','writing']}
        def response(data):
            nonlocal known
            old=client.post(path+'/live',json=reader,headers=headers)
            new=client.post(path+'/live',json={**reader,'protocol':2,'known':known},headers=headers)
            assert old.status_code==new.status_code==200
            # A separate uncompressed response exposes the acknowledged state without changing the sender.
            frame=client.post(path+'/live',json={**reader,'protocol':2},headers=fixture.student).get_json()['frames'][0]
            known={frame['client_id']:{'token':frame['token'],**frame['parts']}}
            return len(old.data),len(new.data)
        client.post(path+'/live',json=sender,headers=fixture.admin);response(sender)
        for scenario in totals:
            for index in range(30):
                if scenario!='stationary':
                    sender['sequence']+=1;sender['pointer']['x']+=1
                    if scenario=='writing':
                        sender['pointer']['drawing']=True;sender['draft']['complete']=False
                        sender['draft']['object']['points'][-1]+=1
                    client.post(path+'/live',json=sender,headers=fixture.admin)
                before,after=response(sender);totals[scenario][0]+=before;totals[scenario][1]+=after
        results={key:{'legacy_compressed_bytes':old,'optimized_compressed_bytes':new,'reduction_percent':round(100*(1-new/old),1)} for key,(old,new) in totals.items()}
        raw=fixture.image(large=True);image=client.post(path+'/images',data=raw,headers=fixture.student).get_json()
        full=client.get(path+'/images/'+image['image_id'],headers=fixture.student)
        repeat=client.get(path+'/images/'+image['image_id'],headers={**fixture.student,'If-None-Match':full.headers['ETag']})
        assert repeat.status_code==304
        results['reopened_image']={'initial_body_bytes':len(full.data),'validated_body_bytes':len(repeat.data),'status':repeat.status_code}
        print(json.dumps(results,indent=2))
    finally:
        fixture.tearDown()


if __name__=='__main__':main()
