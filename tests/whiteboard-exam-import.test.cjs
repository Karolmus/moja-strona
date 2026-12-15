const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard-materials.js','utf8');

test('undo and redo sit immediately beside the main pen, before the line tool',()=>{
    const primary=html.slice(html.indexOf('class="tool-group primary-tools"'),html.indexOf('id="moreToolsToggle"'));
    assert.match(primary,/data-tool="pen"[\s\S]*?id="undoBoard"[\s\S]*?id="redoBoard"[\s\S]*?data-tool="line"/);
    for(const id of ['undoBoard','redoBoard'])assert.equal((html.match(new RegExp(`id="${id}"`,'g'))||[]).length,1);
    assert.doesNotMatch(html.slice(html.indexOf('id="moreTools"')),/id="undoBoard"|id="redoBoard"/);
});

test('lesson materials include a matura exam picker and an optional task range',()=>{
    assert.match(html,/<option value="exam">Arkusz egzaminacyjny<\/option>/);
    for(const id of ['examFields','examLevel','examSource','examFrom','examTo'])assert.ok(html.includes(`id="${id}"`));
    assert.match(js,/options\.request\('\/api\/boards\/exam-catalog'\)/);
    assert.match(js,/options\.request\('\/api\/boards\/exam-tasks\?'/);
    assert.match(js,/options\.importExam\(\{source_id:\$\('examSource'\)\.value,from_file:\$\('examFrom'\)\.value,to_file:\$\('examTo'\)\.value,at\}\)/);
    assert.match(fs.readFileSync('static/whiteboard.js','utf8'),/importExam:data=>importBoardTasks\('exam-tasks',data\)/);
});

test('separate lesson and exam buttons have visible labels, open the matching source and remain teacher-only',()=>{
    for(const [id,label,source] of [['showLessons','LEKCJE','lesson'],['showExams','EGZ','exam']]){
        assert.match(html,new RegExp(`id="${id}" data-teacher-tool[^>]*aria-controls="lessonPanel"[^>]*>[\\s\\S]*?class="tool-badge"[^>]*>${label}</span>`));
        assert.ok(js.includes(`$('${id}').addEventListener('click',()=>materials('${source}'))`));
    }
    assert.match(html,/<select id="examLevel">[\s\S]*?<option value="egzamin_osmoklasisty">/);
    assert.match(js,/function setOpen\(open\)/);
    assert.match(js,/showExams'\)\.setAttribute\('aria-expanded',String\(open&&exam\)\)/);
    assert.match(fs.readFileSync('static/whiteboard.js','utf8'),/'showSheets','showLessons','showExams'/);
});

test('switching sources invalidates old ranges and rechecks the selected source after async loads',()=>{
    assert.match(js,/lessonVersion\+\+;examVersion\+\+;clearStudentTasks\(\);setReady\(false\)/);
    assert.match(js,/version!==examVersion\|\|\$\('materialSource'\)\.value!=='exam'/);
    assert.match(js,/if\(catalog\)\{await fillRange\(\);return;\}/);
    assert.match(js,/if\(importBusy\|\|!sourceReady\)return/);
    assert.match(js,/for\(const prefix of \['lesson','exam'\]\)/);
});
