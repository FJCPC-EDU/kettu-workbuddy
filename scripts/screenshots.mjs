// Renders the listing screenshots from the panel preview into .kettu/screenshots/.
// Drives a headless Chromium browser (Edge or Chrome) over the DevTools protocol so each
// shot has an exact viewport (desktop and phone widths). No npm dependencies.
// Run: node scripts/screenshots.mjs
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, '.kettu', 'screenshots')
const previewPort = Number(process.env.PREVIEW_PORT || 4187)
const debugPort = Number(process.env.CDP_PORT || 9347)

const browsers = [
  process.env.KETTU_ICON_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean)
const browser = browsers.find((p) => existsSync(p))
if (!browser) {
  console.error('No Edge/Chrome found for screenshots. Set KETTU_ICON_BROWSER to a Chromium browser executable.')
  process.exit(1)
}

const shots = [
  { file: 'live.png', query: 'tab=live', width: 860, height: 1180 },
  { file: 'live-mobile.png', query: 'tab=live&theme=dark&lang=en', width: 390, height: 844, mobile: true },
  { file: 'accounts.png', query: 'tab=accounts', width: 1080, height: 1080 },
  { file: 'checkin.png', query: 'tab=tasks', width: 1080, height: 1620 },
  { file: 'usage.png', query: 'tab=usage', width: 1080, height: 1024 },
  { file: 'models.png', query: 'tab=provider', width: 1080, height: 1152 },
  { file: 'settings.png', query: 'tab=settings', width: 1080, height: 648 },
  { file: 'dark.png', query: 'tab=provider&theme=dark&lang=en', width: 1080, height: 1152 },
  { file: 'mobile.png', query: 'tab=accounts', width: 390, height: 844, mobile: true },
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, timeoutMs, what) {
  const start = Date.now()
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for ' + what)
    await sleep(120)
  }
}

mkdirSync(outDir, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'kettu-wb-shots-'))
const preview = spawn(process.execPath, [join(root, 'scripts', 'preview.mjs')], {
  env: Object.assign({}, process.env, { PORT: String(previewPort) }),
  stdio: ['ignore', 'pipe', 'inherit'],
})
let chrome
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('preview server did not start')), 8000)
    preview.stdout.on('data', (chunk) => {
      if (String(chunk).includes('preview')) {
        clearTimeout(timer)
        resolve()
      }
    })
    preview.on('exit', (code) => reject(new Error('preview server exited with ' + code)))
  })

  chrome = spawn(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
    `--user-data-dir=${join(work, 'profile')}`, `--remote-debugging-port=${debugPort}`, 'about:blank',
  ], { stdio: 'ignore' })
  const page = await waitFor(async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json`)
      const list = await res.json()
      return list.find((t) => t.type === 'page')
    } catch (e) {
      return null
    }
  }, 15000, 'browser debug port')

  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', () => reject(new Error('could not connect to the browser')), { once: true })
  })
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  })
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, (msg) => (msg.error ? reject(new Error(method + ': ' + msg.error.message)) : resolve(msg.result)))
      ws.send(JSON.stringify({ id, method, params: params || {} }))
    })

  await send('Page.enable')
  for (const shot of shots) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: shot.width,
      height: shot.height,
      deviceScaleFactor: 2,
      mobile: !!shot.mobile,
    })
    const url = `http://127.0.0.1:${previewPort}/?${shot.query}`
    await send('Page.navigate', { url })
    const params = new URLSearchParams(shot.query)
    await waitFor(async () => {
      try {
        const r = await send('Runtime.evaluate', {
          expression: `document.querySelector('.tab[aria-selected="true"]')?.dataset.tab === ${JSON.stringify(params.get('tab'))} && document.querySelector('#panel-' + ${JSON.stringify(params.get('tab'))})?.childElementCount > 0`,
          returnByValue: true,
        })
        return r && r.result && r.result.value === true
      } catch (e) {
        return false
      }
    }, 10000, 'panel render for ' + shot.file)
    await sleep(350)
    const shotResult = await send('Page.captureScreenshot', { format: 'png' })
    const out = join(outDir, shot.file)
    writeFileSync(out, Buffer.from(shotResult.data, 'base64'))
    console.log('wrote .kettu/screenshots/' + shot.file)
  }
  ws.close()
} finally {
  if (chrome) chrome.kill()
  preview.kill()
  await sleep(300)
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}
