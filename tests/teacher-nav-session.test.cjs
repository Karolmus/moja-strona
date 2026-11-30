const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/auth.js','utf8');
function setup(){
    const item=(href,dataset={})=>({href,dataset,hidden:false,innerText:'',classList:{toggle(){}},getAttribute(){return this.href;},appendChild(){}});
    const links=[item('index.html'),item('zapisy.html'),item('zadania.html'),item('tablica.html',{authBoard:''}),item('kontakt.html'),item('admin.html',{authPanel:''}),item('login.html',{authLogin:''})];
    const user=item(''),logout=item(''),selectors={'[data-auth-login]':links[6],'[data-auth-panel]':links[5],'[data-auth-board]':links[3],'[data-auth-user]':user,'[data-auth-logout]':logout};
    const nav={dataset:{},querySelector:selector=>selectors[selector]||null,querySelectorAll:()=>links};
    const window={location:{pathname:'/admin.html'},logoutCurrentUser:async()=>{},refreshAdminProspectBadge(){},updateStudentNotifications(){}};
    const context={window,document:{querySelector:()=>nav,createElement:()=>item('')},showPrivacyPolicyPrompt(){},applyProspectBadge(){}};
    vm.runInNewContext(source.slice(source.indexOf('    window.updateAuthNav ='),source.indexOf('    window.refreshAuthNav =')),context);
    return {window,nav,links,user,logout};
}
test('teacher navigation exposes the full account identity and a working logout action alongside the four main links',()=>{
    const app=setup();app.window.updateAuthNav({role:'teacher',display_name:'Anna Żółć-Kowalska',email:'anna_zolc_kowalska'});
    assert.equal(app.nav.dataset.authRole,'teacher');assert.equal(app.user.hidden,false);
    assert.equal(app.user.innerText,'Zalogowano: Anna Żółć-Kowalska');assert.equal(app.user.title,'anna_zolc_kowalska');
    assert.equal(app.logout.hidden,false);assert.equal(app.logout.onclick,app.window.logoutCurrentUser);
    assert.deepEqual(app.links.filter(link=>!link.hidden).map(link=>link.href),['index.html','zadania.html','tablica.html','admin.html']);
});
test('role and signed-out transitions restore public navigation and never expose logout to guests',()=>{
    const app=setup();app.window.updateAuthNav({role:'teacher',email:'teacher@example.test'});
    assert.equal(app.user.innerText,'Zalogowano: teacher@example.test');
    app.window.updateAuthNav(null);assert.equal(app.user.hidden,true);assert.equal(app.logout.hidden,true);assert.equal(app.nav.dataset.authRole,'guest');
    assert.deepEqual(app.links.filter(link=>!link.hidden).map(link=>link.href),['index.html','zapisy.html','zadania.html','kontakt.html','login.html']);
    for(const role of ['student','admin']){
        app.window.updateAuthNav({role,display_name:role});assert.equal(app.user.hidden,false);assert.equal(app.logout.hidden,false);
        assert.equal(app.links[5].innerText,role==='student'?'Konto':'Mój panel');
    }
});
test('logout clears persistent and temporary sessions and returns to login even when the server cannot be reached',async()=>{
    for(const unavailable of [false,true]){
        const storage=()=>({data:new Map(),getItem(key){return this.data.get(key);},setItem(key,value){this.data.set(key,value);},removeItem(key){this.data.delete(key);}});
        const window={location:{hostname:'example.test'},localStorage:storage(),sessionStorage:storage()};
        vm.runInNewContext(source.slice(0,source.indexOf('    function privacyConsentKey'))+'})();',{window,console:{warn(){}}});
        window.localStorage.setItem('deltaSigmaAuthToken','persistent');window.sessionStorage.setItem('deltaSigmaAuthToken','temporary');
        let path,method;window.apiFetch=async(p,options)=>{path=p;method=options.method;if(unavailable)throw new Error('offline');};
        await window.logoutCurrentUser();assert.equal(path,'/api/auth/logout');assert.equal(method,'POST');
        assert.equal(window.getAuthToken(),undefined);assert.equal(window.location.href,'login.html');
        assert.equal(window.localStorage.data.size,0);assert.equal(window.sessionStorage.data.size,0);
    }
});
test('mobile teachers keep their account label visible and all pages invalidate cached navigation assets',()=>{
    const css=fs.readFileSync('nav.css','utf8');assert.match(css,/\.main-nav\[data-auth-role="teacher"\] \.nav-user\s*\{[^}]*display: block;/);
    for(const file of fs.readdirSync('.').filter(name=>name.endsWith('.html'))){
        const html=fs.readFileSync(file,'utf8');
        if(html.includes('src="static/auth.js?'))assert.match(html,/src="static\/auth.js\?v=20261129-teacher-session"/);
        if(html.includes('href="nav.css?'))assert.match(html,/href="nav.css\?v=20261129-teacher-session"/);
    }
});
