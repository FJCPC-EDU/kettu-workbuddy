// Renders assets/icon.svg to assets/icon.png (512x512 RGBA PNG, transparent corners)
// with a headless Chromium browser (Edge or Chrome). No npm dependencies.
// Run: node scripts/make-icon.mjs
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svgPath = join(root, 'assets', 'icon.svg')
const outPath = join(root, 'assets', 'icon.png')
const SIZE = 512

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
  console.error('No Edge/Chrome found for rendering. Set KETTU_ICON_BROWSER to a Chromium browser executable.')
  process.exit(1)
}

const svg = readFileSync(svgPath, 'utf8')
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent;width:${SIZE}px;height:${SIZE}px;overflow:hidden}
svg{display:block;width:${SIZE}px;height:${SIZE}px}</style></head><body>${svg}</body></html>`

const work = mkdtempSync(join(tmpdir(), 'kettu-wb-icon-'))
const htmlPath = join(work, 'icon.html')
const profile = join(work, 'profile')
writeFileSync(htmlPath, html, 'utf8')
try {
  if (existsSync(outPath)) rmSync(outPath)
  execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, '--force-device-scale-factor=1',
    `--window-size=${SIZE},${SIZE}`, '--default-background-color=00000000',
    `--screenshot=${outPath}`, pathToFileURL(htmlPath).href,
  ], { stdio: 'ignore', timeout: 60000 })
  if (!existsSync(outPath)) throw new Error('screenshot was not written')
  const png = readFileSync(outPath)
  const isPng = png.length > 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => png[i] === b)
  const w = isPng ? png.readUInt32BE(16) : 0
  const h = isPng ? png.readUInt32BE(20) : 0
  if (!isPng || w !== SIZE || h !== SIZE) throw new Error(`unexpected screenshot ${w}x${h}`)
  console.log(`wrote assets/icon.png (${w}x${h}, ${png.length} bytes)`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
