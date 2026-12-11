const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Store } = require('./lib/store.cjs');
const S = require('./lib/safe.cjs');
const { version } = require('./package.json');

function createApp(options = {}) {
  const root = options.root || __dirname;
  const store = options.store || new Store(root, options);
  const token = options.token || crypto.randomBytes(32).toString('hex');
  const instance = S.id();
  let server;
  function send(res, status, value, type = 'application/json; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value);
  }
  async function body(req) {
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > 3 * 1024 * 1024) throw new S.AppError('请求正文过大', 413); chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new S.AppError('请求不是有效 JSON'); }
  }
  server = http.createServer(async (req, res) => {
    try {
      const port = server.address().port;
      const origin = 'http://127.0.0.1:' + port;
      if (req.headers.host !== '127.0.0.1:' + port && req.headers.host !== 'localhost:' + port) throw new S.AppError('Host 不匹配', 403);
      const url = new URL(req.url, origin);
      if (url.pathname === '/health' && req.method === 'GET') return send(res, 200, { app: 'codex-shelf', version, instance });
      if (url.pathname.startsWith('/api/')) {
        if (req.headers.origin && req.headers.origin !== origin && req.headers.origin !== 'http://localhost:' + port) throw new S.AppError('跨站请求已拒绝', 403);
        const supplied = req.headers.authorization || '';
        const expected = 'Bearer ' + token;
        if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw new S.AppError('需要本地会话令牌，请从启动入口重新打开', 401);
        const p = url.pathname;
        if (req.method === 'GET') {
          if (p === '/api/state') return send(res, 200, store.summary());
          if (p === '/api/item') return send(res, 200, store.get(url.searchParams.get('id')));
          if (p === '/api/history') return send(res, 200, store.history(url.searchParams.get('id')));
          throw new S.AppError('接口不存在', 404);
        }
        if (!['POST', 'PUT'].includes(req.method)) throw new S.AppError('方法不支持', 405);
        const b = await body(req);
        let result;
        if (p === '/api/refresh') result = store.refresh();
        else if (p === '/api/prompts' && req.method === 'POST') result = store.savePrompt(b);
        else if (/^\/api\/prompts\/[^/]+$/.test(p) && req.method === 'PUT') result = store.savePrompt(b, p.split('/').pop());
        else if (p === '/api/clone') result = store.clonePrompt(b.id);
        else if (p === '/api/fork') result = store.forkItem(b.id, b);
        else if (p === '/api/save-item') result = store.replaceItem(b.id, b);
        else if (p === '/api/content/restore' && b.confirmed === true) result = store.restoreContent(b.id);
        else if (p === '/api/history/restore') result = store.restorePrompt(b.id, b.version);
        else if (p === '/api/skills' && req.method === 'POST') result = store.saveSkill(b);
        else if (/^\/api\/skills\/[^/]+$/.test(p) && req.method === 'PUT') result = store.saveSkill(b, p.split('/').pop());
        else if (p === '/api/skills/import') {
          if (!b.preview) {
            const current = store.importSkill(b.path, true);
            if (current.digest !== b.digest) throw new S.AppError('目录在预览后发生变化，请重新预览', 409);
          }
          result = store.importSkill(b.path, !!b.preview);
        }
        else if (p === '/api/skills/install' && b.confirmed === true) result = store.installSkill(b.id);
        else if (p === '/api/skills/disable' && b.confirmed === true) result = store.disableSkill(b.id);
        else if (p === '/api/preview') result = store.preview(b.mode);
        else if (p === '/api/apply' && b.confirmed === true) result = store.apply(b.planId);
        else if (p === '/api/rollback' && b.confirmed === true) result = store.rollback(b.id);
        else if (p === '/api/settings' && b.confirmed === true) result = store.updateHome(b.codexHome);
        else if (p === '/api/open') {
          let target = b.id ? store.get(b.id).path : ({ project: root, codex: store.settings.codexHome, data: store.data })[b.target];
          if (!target || !fs.existsSync(target)) throw new S.AppError('目录不存在');
          S.noLinks(target);
          if (fs.statSync(target).isFile()) target = path.dirname(target);
          if (process.platform === 'win32') spawn('explorer.exe', [target], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
          result = { opened: target };
        }
        else if (p === '/api/exit') {
          send(res, 200, { stopped: true });
          setTimeout(() => server.close(), 50);
          return;
        } else throw new S.AppError('接口不存在或缺少明确确认', 400);
        return send(res, 200, result);
      }
      if (req.method !== 'GET') throw new S.AppError('方法不支持', 405);
      const assets = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'], '/favicon.ico': ['favicon.ico', 'image/x-icon'], '/app.webmanifest': ['app.webmanifest', 'application/manifest+json'] };
      for (const size of [16,20,24,32,40,48,64,128,192,256,512]) assets['/icons/icon-' + size + '.png'] = ['icons/icon-' + size + '.png', 'image/png'];
      assets['/norms.js'] = ['norms.js', 'text/javascript; charset=utf-8'];
      const asset = assets[url.pathname];
      if (!asset) throw new S.AppError('页面不存在', 404);
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
      return send(res, 200, fs.readFileSync(path.join(root, 'public', asset[0])), asset[1]);
    } catch (e) { if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : '本地操作失败：' + e.message }); else res.end(); }
  });
  return { server, store, token, instance };
}
function openBrowser(url) {
  if (process.platform !== 'win32') return;
  const candidates = [path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe')];
  const browser = candidates.find(p => fs.existsSync(p));
  const child = browser ? spawn(browser, ['--app=' + url, '--new-window'], { detached: true, stdio: 'ignore', windowsHide: true }) : spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {}); child.unref();
}
async function main() {
  const args = process.argv.slice(2);
  const option = name => args.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
  const dataDir = option('data-dir') || path.join(__dirname, '.data');
  const runtimeFile = path.join(dataDir, 'runtime.json');
  const previous = S.jsonRead(runtimeFile, null);
  if (previous && Number.isInteger(previous.port) && /^[a-f0-9]{64}$/.test(previous.token)) {
    try {
      const response = await fetch('http://127.0.0.1:' + previous.port + '/health', { signal: AbortSignal.timeout(700) });
      const health = await response.json();
      if (health.app === 'codex-shelf' && health.instance === previous.instance) {
        if (args.includes('--stop')) await fetch('http://127.0.0.1:' + previous.port + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + previous.token }, body: '{}' });
        else if (args.includes('--open')) openBrowser('http://127.0.0.1:' + previous.port + '/#token=' + previous.token);
        console.log('Codex Shelf：已使用现有本地进程。'); return;
      }
    } catch { /* A stale runtime record never justifies killing another process. */ }
  }
  if (args.includes('--stop')) { console.log('没有运行中的 Codex Shelf。'); return; }
  const app = createApp({ root: __dirname, dataDir, codexHome: option('codex-home') });
  app.server.listen(Number(option('port')) || 0, '127.0.0.1', () => {
    const port = app.server.address().port;
    S.jsonWrite(runtimeFile, { pid: process.pid, port, token: app.token, instance: app.instance });
    console.log('Codex Shelf ready: http://127.0.0.1:' + port);
    if (args.includes('--open')) openBrowser('http://127.0.0.1:' + port + '/#token=' + app.token);
  });
  app.server.on('close', () => {
    const current = S.jsonRead(runtimeFile, null);
    if (current?.instance === app.instance) fs.unlinkSync(runtimeFile);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.server.close());
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { createApp };
