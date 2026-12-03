// Isolated localhost accounts and database only.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password='local-preview-password'){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.ok(r.ok);return r.json();}
    const teacher=await login('board-teacher@example.test');
    async function api(route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;}
    const pupil=await api('/api/admin/students',{email:'paper-ink-'+crypto.randomUUID().slice(0,8),display_name:'Uczeń kolory QA'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Kolor pisaka na zdjęciu'})).board,path='/api/boards/'+board.id;
    const image=await fetch(base+path+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/webp'},body:fs.readFileSync('zadania/kurs/mp/lekcja_7/info_3.webp')}).then(r=>r.json());assert.ok(image.image_id);
    async function put(object,id=crypto.randomUUID(),expected_version=0){return(await api(path+'/objects',{id,expected_version,op_id:crypto.randomUUID(),object})).change;}
    const photo=await put({type:'image',imageId:image.image_id,x:3000,y:240,width:500,height:360,color:'#202631',stroke:2});
    const inside=await put({type:'pen',x:3100,y:320,points:[0,0,180,0],smooth:true,color:'#202631',stroke:6});
    const outside=await put({type:'pen',x:3100,y:740,points:[0,0,180,0],smooth:true,color:'#202631',stroke:6});
    const crossing=await put({type:'pen',x:2950,y:450,points:[0,0,700,0],smooth:true,color:'#202631',stroke:6});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
    async function open(session,theme){const c=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(c);await c.addInitScript(({token,email,theme})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');localStorage.setItem('dsBoardTheme',theme);},{token:session.token,email:session.user.email,theme});const p=await c.newPage();p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message));await p.goto(base+'/tablica.html?board='+board.id);await idle(p);await p.locator('#fitBoard').click();await p.waitForFunction(()=>document.querySelector('#boardImages img')?.naturalWidth>0);return p;}
    async function pixel(p,id,x,y){return p.evaluate(({id,x,y})=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),layer=node.getLayer();layer.draw();const canvas=layer.getCanvas(),ratio=canvas.getPixelRatio();return [...canvas.getContext()._context.getImageData(Math.round((stage.x()+x*stage.scaleX())*ratio),Math.round((stage.y()+y*stage.scaleY())*ratio),1,1).data];},{id,x,y});}
    const black=value=>assert.ok(value[0]<80&&value[1]<80&&value[2]<80&&value[3]>230,'Expected black ink: '+value);
    const light=value=>assert.ok(value[0]>180&&value[1]>180&&value[2]>180&&value[3]>230,'Expected readable light ink: '+value);
    async function point(p,x,y){return p.evaluate(({x,y})=>{const stage=Konva.stages[0],r=stage.container().getBoundingClientRect();return{x:r.x+stage.x()+x*stage.scaleX(),y:r.y+stage.y()+y*stage.scaleY()};},{x,y});}
    try{
        const t=await open(teacher,'light'),s=await open(student,'dark');
        black(await pixel(t,inside.id,3180,320));black(await pixel(s,inside.id,3180,320));light(await pixel(s,outside.id,3180,740));
        black(await pixel(s,crossing.id,3180,450));light(await pixel(s,crossing.id,2965,450));
        await t.locator('#toggleTheme').click();black(await pixel(t,inside.id,3180,320));light(await pixel(t,outside.id,3180,740));
        const a=await point(t,3100,520),b=await point(t,3240,520);await t.mouse.move(a.x,a.y);await t.mouse.down();
        for(let i=1;i<=16;i++){await t.mouse.move(a.x+(b.x-a.x)*i/16,a.y);await new Promise(r=>setTimeout(r,25));}
        await s.waitForFunction(()=>Konva.stages[0].findOne('.peer-draft'));
        const live=await s.evaluate(()=>{const stage=Konva.stages[0],node=stage.findOne('.peer-draft');return{id:node.getAttr('draftId')};});
        await s.waitForFunction(()=>Konva.stages[0].findOne('.peer-draft')?.getChildren()[0]?.getAttr('data')?.length>20);
        const draftPixel=await s.evaluate(()=>{const stage=Konva.stages[0],node=stage.findOne('.peer-draft'),layer=node.getLayer();layer.draw();const c=layer.getCanvas(),r=c.getPixelRatio();return [...c.getContext()._context.getImageData(Math.round((stage.x()+3140*stage.scaleX())*r),Math.round((stage.y()+520*stage.scaleY())*r),1,1).data];});black(draftPixel);
        await t.mouse.up();await idle(t);await s.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),live.id);black(await pixel(s,live.id,3140,520));
        const saved=(await api(path)).changes.find(row=>row.id===live.id);assert.equal(saved.object.color,'#202631');
        const moved=await put({...photo.object,x:3600},photo.id,photo.version);await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.x()===3600,photo.id);light(await pixel(s,inside.id,3180,320));
        await put(photo.object,photo.id,moved.version);await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.x()===3000,photo.id);black(await pixel(s,inside.id,3180,320));
        await s.locator('#toggleTheme').click();black(await pixel(s,inside.id,3180,320));black(await pixel(s,outside.id,3180,740));
        await s.locator('#toggleTheme').click();await s.screenshot({path:out+'/whiteboard-paper-ink-student.png',scale:'css'});
        await s.reload();await idle(s);await s.locator('#fitBoard').click();black(await pixel(s,inside.id,3180,320));light(await pixel(s,outside.id,3180,740));
        const performance=await s.evaluate(()=>{const stage=Konva.stages[0],layer=stage.getLayers()[1],group=new Konva.Group({listening:false});layer.add(group);
            for(let i=0;i<400;i++){const node=new Konva.Line({x:3050+(i%20)*28,y:280+Math.floor(i/20)*28,points:[0,0,8,7,16,0,24,7],stroke:'#202631',strokeWidth:3});DSWhiteboardTheme.paint(node,true);group.add(node);}
            layer.draw();const times=[];for(let i=0;i<12;i++){const start=window.performance.now();layer.draw();times.push(window.performance.now()-start);}group.destroy();layer.draw();times.sort((a,b)=>a-b);return{additionalStrokes:400,medianDrawMs:times[6],maxDrawMs:times.at(-1)};});
        await t.evaluate(()=>{const original=DSWhiteboardPdf.create;window.qaPdf=[];DSWhiteboardPdf.create=(bounds,render,progress,keep)=>original(bounds,async rect=>{const canvas=await render(rect),data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let hash=2166136261;for(const value of data)hash=Math.imul(hash^value,16777619);window.qaPdf.push(hash>>>0);return canvas;},progress,keep);});
        const exports=[];for(const theme of ['dark','light']){if(await t.evaluate(()=>document.documentElement.dataset.boardTheme)!==theme)await t.locator('#toggleTheme').click();await t.evaluate(()=>{window.qaPdf=[];});const ready=t.waitForEvent('download');await t.locator('#exportPdf').click();await(await ready).saveAs('/private/tmp/ds-paper-ink-'+theme+'.pdf');await t.waitForFunction(()=>document.querySelector('#exportPdf').getAttribute('aria-busy')==='false');exports.push(await t.evaluate(()=>window.qaPdf));}assert.deepEqual(exports[0],exports[1]);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,blackOnTaskImage:true,readableOnDarkCanvas:true,strokeCrossingImageEdge:true,liveInk:true,savedInk:true,canonicalColorUnchanged:true,movingImage:true,themeSwitch:true,reload:true,pdfPixelsIdentical:true,performance,errors},null,2));
    }catch(error){for(const [i,c] of contexts.entries())await c.pages()[0].screenshot({path:out+'/paper-ink-debug-'+i+'.png',scale:'css'});throw error;}
    finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
