// Local preview of the panel with demo data and a stand-in kettu page API.
// For development only: node scripts/preview.mjs  →  http://127.0.0.1:4183
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const uiDir = join(root, 'sh.kettu', 'ui')
const port = Number(process.env.PORT || 4183)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
const themes = JSON.parse(readFileSync(join(root, 'scripts', 'theme-tokens.json'), 'utf8'))
const demoModels = JSON.parse(readFileSync(join(root, 'scripts', 'demo-models.json'), 'utf8'))
const demoSelected = ['deepseek-v4.1-flash', 'kimi-k3.1-pro', 'minimax-m4']

const now = Date.now()
const bjDay = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
const snapshot = {
  version: '0.4.0',
  now,
  busy: false,
  accounts: [
    {
      id: 'wb_demo1', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      name: '示例账号 · 演示团队', uidTail: 'a1b2c3', enterprise: true, enterpriseName: '演示团队',
      expired: false, expiredReason: '', expiresAt: now + 20 * 86400000, hasRefresh: true,
      credits: { total: 128.5, soonest: now + 4 * 86400000, at: now }, checkin: { day: bjDay, outcome: 'claimed', credit: 100, streak: 12, at: now },
      streak: { days: 12, nextTier: '14d', remaining: 2, makeup: 1, active: true, at: now }, lastError: '', lastErrorAt: 0, tasksAt: now,
    },
    {
      id: 'wb_demo2', site: 'workbuddy-ai', siteName: 'WorkBuddy AI 国际版', siteShort: '国际版', intl: true,
      name: 'Demo AI Account', uidTail: 'd4e5f6', enterprise: false, enterpriseName: '',
      expired: false, expiredReason: '', expiresAt: now + 5 * 86400000, hasRefresh: true,
      credits: { total: 42, soonest: 0, at: now }, checkin: null,
      streak: { days: 3, nextTier: '14d', remaining: 11, makeup: 0, active: false, at: now }, lastError: '', lastErrorAt: 0, tasksAt: now,
    },
    {
      id: 'wb_demo3', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      name: '旧账号', uidTail: '998877', enterprise: false, enterpriseName: '',
      expired: true, expiredReason: '续期令牌被 WorkBuddy 拒绝', expiresAt: now - 2 * 86400000, hasRefresh: true,
      credits: null, checkin: null, streak: null, lastError: 'WorkBuddy 拒绝了续期令牌，请重新登录：旧账号', lastErrorAt: now - 3600000, tasksAt: 0,
    },
  ],
  logins: [],
  job: {
    id: 'job_demo', kind: 'tasks', action: 'all', task: '', state: 'done', startedAt: now - 3600000, finishedAt: now - 3540000,
    message: '执行全部任务：1 个成功。示例账号 · 演示团队：连登活跃：连续 12 天；成长任务：检查 9 项，领奖 2 项；猫猫旅行：traveling；连登福利：连续 12 天，抽奖 1 次',
    progress: { done: 2, total: 2 },
    results: [
      { accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', siteShort: '国内版', ok: true, text: '连登活跃：连续 12 天；成长任务：检查 9 项，领奖 2 项；猫猫旅行：traveling；连登福利：连续 12 天，抽奖 1 次', at: now - 3540000 },
      { accountId: 'wb_demo2', accountName: 'Demo AI Account', siteShort: '国际版', ok: false, text: '部分失败：连登活跃：连续 3 天；成长任务：检查 0 项，领奖 0 项', at: now - 3530000 },
    ],
  },
  log: [
    { at: now - 3600000, level: 'ok', accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', text: '签到成功，+100 积分，连续 12 天' },
    { at: now - 3540000, level: 'info', accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', text: '猫猫已出发：咖啡馆' },
    { at: now - 36000000, level: 'error', accountId: 'wb_demo3', accountName: '旧账号', text: 'WorkBuddy 拒绝了续期令牌，请重新登录' },
  ],
  relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
  forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, defaultOrigin: 'http://127.0.0.1:57675', stats: { started: 12, finished: 12, failed: 0, reports: 12, lastAt: now, lastAccount: '示例账号', lastModel: 'glm-5.3', lastError: '' } },
  providers: {
    workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', baseUrl: 'https://copilot.tencent.com/v2', enabled: true, registered: true, viaRelay: true, placeholder: '', hasAccounts: true, models: demoSelected.length, available: demoModels, selected: demoSelected, source: 'catalog', catalogAt: now - 7200000, updatedAt: now - 7200000, lastError: '', needsRelayOrigin: false },
    'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', baseUrl: 'https://www.workbuddy.ai/v2', enabled: true, registered: true, viaRelay: true, placeholder: 'login', hasAccounts: false, models: 0, available: [], selected: null, source: '', catalogAt: 0, updatedAt: now - 7200000, lastError: '', needsRelayOrigin: false },
  },
  settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], autoTasks: false, taskTimes: '09:15,21:15', taskTimesList: ['09:15', '21:15'], skillShare: false, buddyAuto: false, notify: true, registerProviders: true },
  schedule: { nextCheckin: { at: now + 18 * 3600000, clock: '09:05' }, nextTasks: null },
  actions: [],
  sites: [],
}

const stub = `
<script>
(() => {
  const snapshot = ${JSON.stringify(snapshot)};
  const THEMES = ${JSON.stringify(themes)};
  const params = new URLSearchParams(location.search);
  const mode = params.get('theme') === 'dark' ? 'dark' : 'light';
  const locale = params.get('lang') === 'en' ? 'en' : 'zh-CN';
  document.documentElement.dataset.theme = mode;
  document.documentElement.lang = locale;
  for (const [k, v] of Object.entries(THEMES[mode])) document.documentElement.style.setProperty(k, v);
  if (params.get('confirm') === '0') {
    for (const p of Object.values(snapshot.providers)) { p.registered = false; p.needsRelayOrigin = true; p.placeholder = ''; p.models = 0; p.source = ''; }
  }
  if (params.get('pending') === '1') {
    snapshot.logins = [{ id: 'lg_demo', site: 'workbuddy', siteName: 'WorkBuddy 国内版', url: 'https://copilot.tencent.com/login?state=demo', createdAt: Date.now(), expiresAt: Date.now() + 300000 }];
  }
  const listeners = [];
  window.kettu = {
    view: 'panel', params: {}, locale, theme: { mode, tokens: THEMES[mode] },
    onLocale(fn) { return () => {} },
    onTheme(fn) { return () => {} },
    postMessage(message) {
      window.__sent = window.__sent || [];
      window.__sent.push(message);
      const emit = (msg) => setTimeout(() => listeners.forEach((fn) => fn(msg)), 60);
      if (message.type === 'hello' || message.type === 'snapshot') {
        emit({ type: 'snapshot', data: snapshot });
        const tab = params.get('tab');
        if (tab) setTimeout(() => { const btn = document.querySelector('[data-tab="' + tab + '"]'); if (btn) btn.click() }, 160);
      }
      else if (message.type === 'login.start') {
        const login = { id: 'lg_demo', site: message.site, siteName: message.site === 'workbuddy' ? 'WorkBuddy 国内版' : 'WorkBuddy AI 国际版', url: 'https://copilot.tencent.com/login?state=demo', createdAt: Date.now(), expiresAt: Date.now() + 300000 };
        snapshot.logins = [login];
        emit({ type: 'login.started', login, opened: true });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'login.poll') {
        emit({ type: 'login.pending', id: message.id });
      } else if (message.type === 'login.cancel') {
        snapshot.logins = []; emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'checkin.run' || message.type === 'tasks.run' || message.type === 'refresh.run') {
        const job = Object.assign({}, snapshot.job, { id: 'job_run', state: 'running', progress: { done: 0, total: 2 }, results: [], action: message.action || '', kind: message.type === 'checkin.run' ? 'checkin' : message.type === 'refresh.run' ? 'refresh' : 'tasks', message: '' });
        snapshot.job = job; snapshot.busy = true;
        emit({ type: 'job', job });
        setTimeout(() => { job.progress = { done: 1, total: 2 }; emit({ type: 'job', job }); }, 400);
        setTimeout(() => { job.state = 'done'; job.progress = { done: 2, total: 2 }; job.finishedAt = Date.now(); job.message = '签到：2 个成功。示例账号：签到成功，+100 积分；Demo AI Account：今日已签到'; job.results = [{ accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', siteShort: '国内版', ok: true, text: '签到成功，+100 积分' }, { accountId: 'wb_demo2', accountName: 'Demo AI Account', siteShort: '国际版', ok: true, text: '今日已签到' }]; snapshot.busy = false; emit({ type: 'job', job }); emit({ type: 'snapshot', data: snapshot }); }, 1100);
      } else if (message.type === 'provider.sync') {
        emit({ type: 'toast', tone: 'ok', message: '已重新同步模型供应商与模型目录' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'prefs.save') {
        Object.assign(snapshot.settings, message.prefs || {});
        emit({ type: 'toast', tone: 'ok', message: '设置已保存' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'models.save') {
        const p = snapshot.providers[message.site];
        if (p) {
          p.selected = Array.isArray(message.ids) ? message.ids : null;
          if (p.selected !== null && p.selected.length === 0) { p.placeholder = 'no-model'; p.models = 0; }
          else { p.placeholder = ''; p.models = p.selected === null ? p.available.length : p.selected.length; p.registered = true; }
        }
        emit({ type: 'toast', tone: 'ok', message: '模型选择已保存' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'log.clear') {
        snapshot.log = []; emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'account.remove' || message.type === 'account.refresh' || message.type === 'login.open') {
        emit({ type: 'snapshot', data: snapshot });
      }
    },
    onMessage(fn) { listeners.push(fn); return () => {}; },
  };
})();
</script>
`

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  let path = decodeURIComponent(url.pathname)
  if (path === '/') path = '/panel.html'
  const file = normalize(join(uiDir, path))
  if (!file.startsWith(uiDir)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  try {
    let body = readFileSync(file, 'utf8')
    if (path === '/panel.html') body = body.replace('<body>', '<body>' + stub)
    res.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`WorkBuddy panel preview: http://127.0.0.1:${port}/`)
})
