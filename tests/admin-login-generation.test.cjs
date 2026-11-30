const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('student and teacher forms require names but allow submitting empty login fields',()=>{
    const html=fs.readFileSync('admin.html','utf8');
    for(const id of ['studentForm','teacherForm']){
        const start=html.indexOf('id="'+id+'"'),form=html.slice(start,html.indexOf('</form>',start));
        const login=form.match(/<input\b[^>]*name="email"[^>]*>/)[0];
        const name=form.match(/<input\b[^>]*name="display_name"[^>]*>/)[0];
        assert.doesNotMatch(login,/\brequired\b/);assert.match(name,/\brequired\b/);
    }
});
test('both credential panels link directly to the login page beside their copy buttons',()=>{
    const html=fs.readFileSync('admin.html','utf8');
    for(const [button,link] of [['copyCredentialsBtn','studentLoginPage'],['copyTeacherCredentials','teacherLoginPage']]){
        assert.match(html,new RegExp(`id="${button}">Kopiuj dane</button>\\s*<a id="${link}" href="login.html" target="_blank" rel="noopener noreferrer">Strona logowania</a>`));
    }
});
test('new, existing and password-unavailable student credentials include the login URL without changing the account details',async()=>{
    const html=fs.readFileSync('admin.html','utf8'),url='https://deltasigma.pl/login.html';
    const context={lastCredentialsText:'',parentLinkFromToken:()=>'',getIssuedPassword:()=>'',fetchStudentCredentials:async()=>({password:'existing-password'}),
        credentialsTitle:{},credentialsLogin:{},credentialsPassword:{},credentialsParentLink:{},credentialsBox:{classList:{add(){}}},
        document:{getElementById:()=>({href:url})},showStatus(){},navigator:{clipboard:{writeText:async text=>{context.copied=text;}}}};
    vm.createContext(context);
    for(const [name,prefix] of [['showCredentials',''],['copyLastCredentials','async '],['copyStudentCredentials','async ']]){
        const start=html.indexOf(`${prefix}function ${name}(`);assert.ok(start>=0);
        vm.runInContext(html.slice(start,html.indexOf('\n}',start)+2),context);
    }
    const student={id:7,email:'jan.k'};
    context.showCredentials('Nowe konto',student,'new-password');await context.copyLastCredentials();
    assert.equal(context.copied,`Login: jan.k\nHasło: new-password\nLogowanie: ${url}`);
    await context.copyStudentCredentials(student);
    assert.equal(context.copied,`Login: jan.k\nHasło: existing-password\nLogowanie: ${url}`);
    context.fetchStudentCredentials=async()=>({});await context.copyStudentCredentials(student);
    assert.equal(context.copied,`Login: jan.k\nHasło: niedostępne - nadaj nowe\nLogowanie: ${url}`);
});
