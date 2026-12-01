const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('admin.html', 'utf8');

function source(name) {
  const start = html.indexOf(`async function ${name}(`);
  assert(start >= 0, name);
  return html.slice(start, html.indexOf('\n}', start) + 2);
}

assert.match(html, /id="coursePreviewLink"/);
assert.match(html, /const adminSessionReady = new Promise/);

async function runBoot(apiFetch, catalogLoader) {
  let sessionResult;
  let analyticsLoads = 0;
  const statusMessages = [];
  const context = vm.createContext({
    adminSessionVerified: false,
    boardStudentPreviewId: null,
    settleAdminSession(value) { sessionResult = value; },
    apiFetch,
    adminEmail: {innerText: ''},
    loadAdminTaskCatalog: catalogLoader,
    loadStudents: async () => {},
    loadSitePrices: async () => {},
    loadMessages: async () => {},
    loadAnalyticsBadge: () => { analyticsLoads += 1; return new Promise(() => {}); },
    showStatus(message) { statusMessages.push(message); },
    document: {body:{classList:{toggle(){}}},querySelectorAll:()=>[]},
    window: {location: {href: 'admin.html'},DSTeachers:{create:()=>({refresh:async()=>{}})},DSBoardStorage:{create:()=>({load:async()=>{}})}}
  });

  vm.runInContext(source('boot'), context);
  const result = await context.boot();
  return {context, result, sessionResult, statusMessages, analyticsLoads};
}

(async () => {
  const interruptedLoad = await runBoot(
    async () => ({authenticated: true, user: {role: 'admin', email: 'admin@example.com'}}),
    async () => {
      const error = new Error('navigation interrupted');
      error.name = 'AbortError';
      throw error;
    }
  );

  assert.equal(interruptedLoad.result, true);
  assert.equal(interruptedLoad.sessionResult, true);
  assert.equal(interruptedLoad.context.adminSessionVerified, true);
  assert.equal(interruptedLoad.context.window.location.href, 'admin.html');
  assert.deepEqual(interruptedLoad.statusMessages, []);
  assert.equal(interruptedLoad.analyticsLoads, 1, 'Analytics does not block panel loading');

  const expiredSession = await runBoot(
    async () => { throw Object.assign(new Error('unauthorized'), {status: 401}); },
    async () => {}
  );

  assert.equal(expiredSession.result, false);
  assert.equal(expiredSession.sessionResult, false);
  assert.equal(expiredSession.context.window.location.href, 'login.html');
  assert.equal(expiredSession.analyticsLoads, 0, 'Analytics starts only after admin authentication');

  console.log('PASS: admin course preview waits for auth and canceled panel loads do not log out');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
