const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function client(hash){const calls=[],window={DS_API_BASE_URL:'https://api.example.test'};vm.runInNewContext(fs.readFileSync('static/whiteboard-access.js','utf8'),{window,location:{hash},URL,URLSearchParams,fetch:async(url,options)=>{calls.push({url,options});return{ok:true,json:async()=>({boards:[]})};}});return{api:window.DSWhiteboardAccess,calls};}
test('student links use fragments and a board-only header, never an account session',async()=>{
    const {api,calls}=client('#access='+'x'.repeat(43));assert.equal(api.active,true);
    await api.request('/api/boards');assert.equal(calls.length,1);assert.equal(calls[0].options.credentials,'omit');assert.equal(calls[0].options.redirect,'error');
    assert.equal(calls[0].options.headers['X-Board-Access'],'x'.repeat(43));assert.ok(!calls[0].url.includes('x'.repeat(43)));
    for(const path of ['/api/auth/me','/api/admin/students','/api/boards/../auth/me','https://other.test/api/boards'])await assert.rejects(api.request(path));
    assert.equal(calls.length,1);
});
test('ordinary accounts have no scoped access and invalid links do not make requests',async()=>{
    assert.equal(client('').api.active,false);
    const {api,calls}=client('#access=bad');await assert.rejects(api.request('/api/boards'));assert.equal(calls.length,0);
});
test('copying a student link is a direct labeled header action next to the student, with rotation separate',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/id="studentList"[^>]*role="tablist"/);assert.doesNotMatch(html,/<select id="studentSelect"/);
    assert.match(html,/<button id="copyStudentLink"[^>]*aria-label="Kopiuj link ucznia"/);
    const menu=html.match(/<div id="studentLinkMenu"[^>]*>(.*?)<\/div>/s)[1];
    assert.doesNotMatch(menu,/id="copyStudentLink"/);assert.match(menu,/id="resetStudentLink"/);
    assert.match(js,/\$\("copyStudentLink"\)\.addEventListener\('click',\(\)=>copyStudentLink\(false\)\)/);
    assert.match(js,/\$\("copyStudentLink"\)\.hidden=!isTeacher/);
    assert.match(js,/disable\('copyStudentLink',!isTeacher\|\|!ownerId\|\|copyingStudentLink\|\|switchingStudent\)/);
    assert.match(js,/if\(rotate&&!confirm\(/);
});
test('teacher geometry is persistent and board branding has no experiment label',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8'),geometry=require('../static/whiteboard-geometry.js');
    assert.doesNotMatch(html,/Eksperyment/);assert.match(html,/img\/logo3\.png/);
    assert.match(js,/if\(isTeacher&&!explicit\)return/);assert.match(js,/toggleGeometry\(\$\("geometryToolbar"\)\.hidden,true\)/);
    assert.notEqual(geometry.icon('cube'),geometry.icon('cuboid'));
    assert.ok(js.indexOf("['diagram:plane','Płaszczyzna']",js.indexOf('const solids='))<js.indexOf("['diagram:cylinder','Walec']",js.indexOf('const solids=')));
});
test('board branding is below the workspace with the requested signature, not in the header',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    const header=html.match(/<header class="board-header">([\s\S]*?)<\/header>/)[1];assert.doesNotMatch(header,/logo3\.png|backToAccount/);
    assert.match(html,/<footer class="board-brand">[\s\S]*id="backToAccount"[\s\S]*Karol Musioł[\s\S]*korepetycje[\s\S]*Delta Sigma[\s\S]*<\/footer>/);
    assert.ok(html.indexOf('<footer class="board-brand">')>html.indexOf('id="backupRecovery"'));
    assert.match(css,/height: calc\(100dvh - var\(--board-header-height,56px\) - 36px\)/);
});
