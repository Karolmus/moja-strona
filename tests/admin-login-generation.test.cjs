const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('student and teacher forms require names but allow submitting empty login fields',()=>{
    const html=fs.readFileSync('admin.html','utf8');
    for(const id of ['studentForm','teacherForm']){
        const start=html.indexOf('id="'+id+'"'),form=html.slice(start,html.indexOf('</form>',start));
        const login=form.match(/<input\b[^>]*name="email"[^>]*>/)[0];
        const name=form.match(/<input\b[^>]*name="display_name"[^>]*>/)[0];
        assert.doesNotMatch(login,/\brequired\b/);assert.match(name,/\brequired\b/);
    }
});
