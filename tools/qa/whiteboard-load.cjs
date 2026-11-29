// This benchmark can only write to the isolated localhost whiteboard preview.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const base='http://127.0.0.1:8799';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token,'Only the isolated fake preview account is supported.');
    let requestBytes=0,responseBytes=0;
    const api=async(path,options={})=>{
        if(options.body)requestBytes+=Buffer.byteLength(options.body);
        const start=performance.now(),response=await fetch(base+path,{...options,headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json'}});
        const raw=await response.text();responseBytes+=Buffer.byteLength(raw);
        assert.ok(response.ok,`${response.status}: ${raw}`);
        return {value:JSON.parse(raw),ms:performance.now()-start,bytes:Buffer.byteLength(raw)};
    };
    const output={};
    for(const count of [150,1000]){
        const room=await api('/api/boards',{method:'POST',body:JSON.stringify({title:`Test obciążenia - ${count}`})});
        const endpoint='/api/boards/'+room.value.board.id;
        const times=[],start=performance.now(),requestStart=requestBytes,responseStart=responseBytes;
        let index=0;
        async function worker(){
            while(index<count){
                const i=index++,points=Array.from({length:96},(_,p)=>[Math.round(p*2*100)/100,Math.round(Math.sin(p/9+i)*14*100)/100]).flat();
                const response=await api(endpoint+'/objects',{method:'POST',body:JSON.stringify({id:randomUUID(),op_id:randomUUID(),expected_version:0,
                    object:{type:'pen',smooth:true,x:(i%6)*210,y:Math.floor(i/6)*55,stroke:2,color:['#202631','#2563eb','#702fa0'][i%3],points}})});
                times.push(response.ms);
            }
        }
        await Promise.all(Array.from({length:4},worker));
        const writeMs=performance.now()-start,writeRequestBytes=requestBytes-requestStart,writeResponseBytes=responseBytes-responseStart;
        const snapshot=await api(endpoint);
        assert.equal(snapshot.value.changes.length,count);assert.equal(snapshot.value.board.revision,count);
        const polls=[];
        for(let i=0;i<30;i++)polls.push(await api(endpoint+'?after='+count));
        times.sort((a,b)=>a-b);
        output[count]={url:base+'/tablica.html?board='+room.value.board.id,objects:count,pointsPerStroke:96,
            snapshotBytes:snapshot.bytes,snapshotMs:Math.round(snapshot.ms),writeMs:Math.round(writeMs),
            writesPerSecond:Math.round(count/writeMs*1000),writeP50Ms:Math.round(times[Math.floor(times.length*.5)]),
            writeP95Ms:Math.round(times[Math.floor(times.length*.95)]),writeRequestBytes,writeResponseBytes,
            idlePollBytes:Math.round(polls.reduce((n,p)=>n+p.bytes,0)/polls.length),idlePollMs:Math.round(polls.reduce((n,p)=>n+p.ms,0)/polls.length)};
    }
    fs.writeFileSync('/private/tmp/ds-whiteboard-load.json',JSON.stringify(output,null,2));
    console.log(JSON.stringify(output,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
