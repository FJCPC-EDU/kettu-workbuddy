// Builds the Tier 3 native companion (Go) into sh.kettu/bin/.
// Usage: node scripts/build-native.mjs [--target win32-x64]
// Requires Go 1.22+ (GO from PATH or %LOCALAPPDATA%/Programs/Go/bin/go.exe on Windows).
import { existsSync, mkdirSync, copyFileSync, statSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const go = process.env.GO || (process.platform === 'win32' ? join(process.env.LOCALAPPDATA || '', 'Programs', 'Go', 'bin', 'go.exe') : 'go')
const goCmd = existsSync(go) ? go : 'go'
const targets = {
  'win32-x64': { GOOS: 'windows', GOARCH: 'amd64', out: 'sh.kettu/bin/kettu-workbuddy-win32-x64.exe' },
  'linux-x64': { GOOS: 'linux', GOARCH: 'amd64', out: 'sh.kettu/bin/kettu-workbuddy-linux-x64' },
  'darwin-arm64': { GOOS: 'darwin', GOARCH: 'arm64', out: 'sh.kettu/bin/kettu-workbuddy-darwin-arm64' },
  'darwin-x64': { GOOS: 'darwin', GOARCH: 'amd64', out: 'sh.kettu/bin/kettu-workbuddy-darwin-x64' },
}
const argv = process.argv.slice(2)
let arg = ''
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--target=')) arg = argv[i].slice('--target='.length)
  else if (argv[i] === '--target' && argv[i + 1]) arg = argv[++i]
}
const host = `${process.platform}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
const wanted = arg ? [arg] : [host]
const res = spawnSync(goCmd, ['version'], { encoding: 'utf8' })
if (res.status !== 0) {
  console.error('go not found (set GO or install Go 1.22+): ' + (res.error ? res.error.message : res.stderr))
  process.exit(1)
}
for (const name of wanted) {
  const t = targets[name]
  if (!t) { console.error('unknown target ' + name + '; known: ' + Object.keys(targets).join(', ')); process.exit(1) }
  mkdirSync(join(root, 'sh.kettu', 'bin'), { recursive: true })
  const out = join(root, t.out)
  const r = spawnSync(goCmd, ['build', '-trimpath', '-ldflags', '-s -w', '-o', out, './cmd/kettu-workbuddy'], {
    cwd: join(root, 'native'),
    env: { ...process.env, CGO_ENABLED: '0', GOOS: t.GOOS, GOARCH: t.GOARCH },
    stdio: 'inherit',
  })
  if (r.status !== 0) process.exit(r.status || 1)
  const size = statSync(out).size
  console.log(`built ${t.out} (${Math.round(size / 1024)} KB, ${name})`)
}
