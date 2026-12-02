const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const model=require('../static/whiteboard-model.js'),header=require('../static/whiteboard-header.js');
test('native screen resolution is preserved on retina displays, with a canvas memory ceiling',()=>{
    assert.equal(model.displayPixelRatio(3,390,760),3);
    assert.equal(model.displayPixelRatio(2,1280,800),2);
    assert.equal(model.displayPixelRatio(undefined,1280,800),1);
    assert.ok(model.displayPixelRatio(3,3840,2160)<2);
});
test('task headings are vector images with escaped source text, not scaled canvas text',()=>{
    const svg=header.svg({width:840,height:56,title:'Lekcja <9> & "x"',topic:'Funkcja',maxPoints:2,course:'mp'});
    assert.match(svg,/viewBox="0 0 840 56"/);
    assert.match(svg,/Lekcja &lt;9&gt; &amp; &quot;x&quot;/);
    assert.match(svg,/0-2 pkt/);
    assert.doesNotMatch(svg,/<script|foreignObject|https:/);
});
test('zoom reset is an accessible button and shortcut badges use the same key map as key handling',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(html,/<button[^>]*id="zoomValue"[^>]*aria-label="Przywróć powiększenie 100%"/);
    assert.match(js,/\$\("zoomValue"\)\.addEventListener\("click",\(\)=>zoomTo\(1\)\)/);
    assert.match(js,/button\.dataset\.shortcut=key/);
    assert.match(js,/const next=toolKeys\[event\.key\.toLowerCase\(\)\]/);
    assert.match(css,/content: attr\(data-shortcut\)/);
});
test('navigation and pen form a separate tool group, and role determines the initial tool',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    const primary=html.slice(html.indexOf('class="tool-group primary-tools"'),html.indexOf('id="moreToolsToggle"'));
    assert.ok(primary);
    assert.deepEqual([...primary.matchAll(/data-tool="([^"]+)"/g)].map(match=>match[1]),['hand','select','pen','line','laser','eraser','erase']);
    assert.doesNotMatch(primary,/id="showLessons"/);assert.match(primary,/id="toggleGeometry"/);
    assert.match(primary,/data-tool="pen"[\s\S]*?data-line-style="solid"[\s\S]*?data-line-style="dashed"/);
    assert.match(html,/<aside id="extrasPanel"[\s\S]*?id="showLessons"/);
    assert.match(primary,/data-line-style="solid"[\s\S]*?data-line-style="dashed"[\s\S]*?class="tool-group widths mobile-extra"[\s\S]*?class="tool-group color-picker mobile-extra"/);
    assert.match(css,/\.primary-tools[^}]*border-right: 2px solid/);
    assert.match(js,/setTool\(isTeacher\?'pen':'hand'\)/);
});
test('save feedback has no visible status and graph scale belongs only to the selection',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.doesNotMatch(html,/id="saveStatus"|whiteboard-feedback\.js/);
    assert.doesNotMatch(js,/graphTarget|saveFeedback/);
    assert.match(js,/\$\("axesSettings"\)\.hidden=!show/);
    assert.match(js,/value\.expression\?`Skala \$\{value\.functionName\|\|'f'\}\(x\)`/);
    assert.match(js,/const record=records\.get\(selected\)/);
    assert.match(js,/Brak połączenia\. Zmiany zostaną zapisane/);
});
test('active ink redraw is isolated from saved objects without reducing input samples',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/new Konva\.Layer\(\{listening:false,name:'active-ink'\}\)/);
    assert.match(js,/\(tool==='erase'\?layer:inkLayer\)\.add\(draft\)/);
    assert.match(js,/\},\[draft\.getLayer\(\)\]\)/);
    assert.match(js,/if\(!pointerFrame\)pointerFrame=requestAnimationFrame/);
    assert.match(js,/getCoalescedEvents/);
    assert.match(js,/const rect=drawing\.rect/);
});
