const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard-site-nav.js','utf8');
function fixture(request){
    const root={hidden:true,innerHTML:''},app={hidden:false,dataset:{view:'library'}},calls=[],warnings=[];
    const context={window:{refreshAuthNav:async()=>calls.push('auth')},document:{getElementById:id=>id==='nav'?root:app},
        fetch:async(...args)=>{calls.push(args);return request(...args);},console:{warn:(...args)=>warnings.push(args)}};
    vm.createContext(context);vm.runInContext(source,context);return {root,app,calls,warnings,api:context.window.DSWhiteboardSiteNav};
}
const response=()=>({ok:true,text:async()=>'<nav class="main-nav">Menu</nav>'});
test('calendar uses the shared navbar once and synchronizes the actual login role',async()=>{
    const f=fixture(response);await f.api.show();assert.equal(f.root.hidden,false);assert.equal(f.app.dataset.siteNav,'ready');
    assert.match(f.root.innerHTML,/main-nav/);assert.ok(f.calls.includes('auth'));
    f.api.hide();assert.equal(f.root.hidden,true);await f.api.show();assert.equal(f.root.hidden,false);
    assert.equal(f.calls.filter(Array.isArray).length,1);
});
test('a delayed navbar response cannot appear over a board opened in the meantime',async()=>{
    let release;const f=fixture(()=>new Promise(resolve=>{release=resolve;}));
    const pending=f.api.show();f.app.dataset.view='board';f.api.hide();release(response());await pending;
    assert.equal(f.root.hidden,true);assert.equal(f.app.dataset.siteNav,undefined);
    f.app.dataset.view='library';await f.api.show();assert.equal(f.root.hidden,false);
});
test('failed menu loading keeps the existing calendar header and can be retried',async()=>{
    let attempts=0;const f=fixture(()=>++attempts===1?{ok:false}:response());
    await f.api.show();assert.equal(f.root.hidden,true);assert.equal(f.app.dataset.siteNav,undefined);assert.equal(f.warnings.length,1);
    await f.api.show();assert.equal(f.root.hidden,false);assert.equal(attempts,2);
});
test('the shared navigation and its layout are limited to the calendar view',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(html,/href="nav\.css/);assert.match(html,/id="nav" class="board-site-nav" hidden/);
    assert.match(js,/DSWhiteboardSiteNav\.hide\(\)/);assert.match(js,/DSWhiteboardSiteNav\.show\(\)/);
    assert.match(css,/\[data-view="library"\]\[data-site-nav="ready"\] > \.board-header \{ display:none/);
    assert.match(css,/\.board-library \{ flex:1; min-height:0; height:auto/);
});
