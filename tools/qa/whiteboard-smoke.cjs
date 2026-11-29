// Seeds only the isolated preview, verifies image bytes and samples incremental reads.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const base = 'http://127.0.0.1:8799';
async function main(){
    const login = await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    const headers={'Authorization':'Bearer '+login.token};
    const api = async (url,options={})=>{
        const response=await fetch(base+url,{...options,headers:{...headers,...options.headers}});
        assert.ok(response.ok,`${response.status} ${await response.clone().text()}`);
        return response;
    };
    const board=(await (await api('/api/admin/boards',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({title:'Kontrola oryginalnych obrazów przed wdrożeniem'})})).json()).board;
    const endpoint='/api/admin/boards/'+board.id;
    const raw=fs.readFileSync(path.join(__dirname,'../../zadania/kurs/mp/lekcja_8/3.png'));
    const image=await (await api(endpoint+'/images',{method:'POST',headers:{'Content-Type':'image/png'},body:raw})).json();
    const downloaded=Buffer.from(await (await api(endpoint+'/images/'+image.image_id)).arrayBuffer());
    assert.deepEqual(downloaded,raw);
    const scene=await (await api(endpoint)).json();
    if(!scene.changes.some(c=>c.object?.imageId===image.image_id)){
        await api(endpoint+'/objects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            id:randomUUID(),op_id:randomUUID(),expected_version:0,
            object:{type:'image',x:210,y:380,width:650,height:Math.round(image.height*650/image.width),imageId:image.image_id}
        })});
    }
    const latest=await (await api(endpoint)).json();
    const start=performance.now();
    let bytes=0;
    for(let i=0;i<30;i++){
        const response=await api(endpoint+'?after='+latest.board.revision);
        const text=await response.text(); bytes+=Buffer.byteLength(text);
        assert.equal(JSON.parse(text).changes.length,0);
    }
    console.log(JSON.stringify({board:base+'/tablica.html?board='+board.id,originalImageBytes:raw.length,
        identicalDownload:true,averageEmptyPollMs:Math.round((performance.now()-start)/30),
        averageEmptyPollBytes:Math.round(bytes/30)}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
