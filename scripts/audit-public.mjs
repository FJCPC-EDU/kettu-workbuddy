// Check the exact public Git tree, not ignored files in the developer's checkout.
// Usage: node scripts/audit-public.mjs <public-base> <candidate-tree-or-commit> [--built]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const [base, ref, built] = process.argv.slice(2)
if (!base || !ref || (built && built !== '--built')) throw Error('Pass a public base, candidate ref and optional --built')
const git = (...args) => execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 })
const failures = new Map()
function check(ok, category) {
  if (!ok) failures.set(category, (failures.get(category) || 0) + 1)
}
const privateText = /(?:[a-z]:[/\\]+users[/\\]+|\/(?:users|home)\/[^\s/]+\/|\b[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|\d{3}\*{3,}\d{4}|\b(?:gh[pousr]_[\w]{20,}|github_pat_[\w]{20,}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9_-]{20,})\b|eyJ[\w-]{15,}\.[\w-]{15,}\.[\w-]{12,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----)/i
const removed = /(?:\/(?:v\d+\/report|v2\/as\/conversations|billing\/ide\/trial)(?=[\s/?'"`])|growthEvent|\b(?:wbBuildEvents?|wbChannel|wbCampaignRun|wbPerformAction|wbSendReports|wbActivateIntlTrial|agent_task_completed|chat_request_send|run_tasks|task_list)\b|['"]tasks\.(?:run|poll|list)['"])/
const signatures = ['4d5a', '7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe']
const binary = /^(.+\/)?(?:[^/]*\.(?:exe|dll|so|dylib|o|obj|a|pdb|zip|log|prof|test|wasm)|(?:tmp|node_modules|bin|\.cache)\/.*)$/i
const approvedImage = /^(?:assets\/icon\.png|\.kettu\/screenshots\/(?:accounts|checkin|usage|dark|live|live-mobile|models|mobile|settings)\.png)$/
const approvedText = /^(?:\.(?:gitattributes|gitignore)|\.kettu\/listing\.json|(?:AGENTS|CHANGELOG|README|THIRD_PARTY_NOTICES)\.md|LICENSE|(?:plugin|package)\.json|assets\/icon\.svg|native\/(?:[^/]+\/)*[^/]+\.(?:go|mod)|scripts\/[\w.-]+\.(?:mjs|json)|sh\.kettu\/(?:icon\.svg|ui\/[\w.-]+\.(?:js|css|html))|src\/[\w.-]+\.js|test\/[\w.-]+\.mjs)$/
const auditFile = 'scripts/audit-public.mjs'
const negativeTests = 'test/public-snapshot.test.mjs'

function checkPng(bytes) {
  check(bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', 'invalid image signature')
  let offset = 8
  let end = false
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    check(['IHDR', 'IDAT', 'IEND'].includes(type), 'unexpected image metadata or chunk')
    offset += 12 + size
    if (type === 'IEND') { end = true; break }
  }
  check(end && offset === bytes.length, 'invalid image bounds or trailing data')
}

function checkText(path, text) {
  if (path !== auditFile) check(!privateText.test(text), 'personal path, contact, account identifier, or credential signature')
  if (path !== auditFile && path !== negativeTests) check(!removed.test(text), 'removed activity implementation or entry point')
}

const entries = git('ls-tree', '-rz', '--full-tree', ref).toString('utf8').split('\0').filter(Boolean)
for (const entry of entries) {
  const [info, path] = entry.split('\t')
  const [mode, type, oid] = info.split(' ')
  check(type === 'blob' && mode === '100644', 'unexpected file mode or object type')
  check(!binary.test(path) && path !== 'sh.kettu/main.js', 'tracked executable, cache, or generated output')
  check(approvedText.test(path) || approvedImage.test(path), 'file outside the public source allowlist')
  const bytes = git('cat-file', 'blob', oid)
  check(!signatures.some((magic) => bytes.subarray(0, 4).toString('hex').startsWith(magic)), 'executable signature in tracked content')
  if (approvedImage.test(path)) checkPng(bytes)
  else {
    check(!bytes.includes(0), 'unexpected binary content')
    checkText(path, new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  }
}
check(entries.length > 0, 'empty public Git tree')

// Re-scan the added lines separately, including statements placed across nearby lines in the tree.
const patch = git('diff', '--no-ext-diff', '--no-renames', '--unified=0', base, ref).toString('utf8')
for (const file of patch.split(/^diff --git /m).slice(1)) {
  const path = /^\+\+\+ b\/(.*)$/m.exec(file)?.[1]
  if (path) checkText(path, file.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1)).join('\n'))
}
git('diff', '--check', base, ref)
if (git('cat-file', '-t', ref).toString().trim() === 'commit') {
  const [head, ...parents] = git('rev-list', '--parents', '-n', '1', ref).toString().trim().split(' ')
  check(parents.length === 1 && parents[0] === git('rev-parse', base).toString().trim(), 'unexpected parent or extra ancestry')
  const [author, committer] = git('show', '-s', '--format=%ae%n%ce', head).toString().trim().split('\n')
  check([author, committer].every((id) => /^\d+\+[\w-]+@users\.noreply\.github\.com$/i.test(id)), 'non-public commit identity')
  const message = git('show', '-s', '--format=%B', head).toString().trim()
  const coAuthor = 'Co-Authored-By: Claude Code <' + 'noreply' + '@' + 'anthropic.com>'
  check(message.endsWith(coAuthor), 'unexpected public co-author attribution')
  check(!privateText.test(message.slice(0, -coAuthor.length)), 'personal data or credential signature in commit text')
}

if (built === '--built') {
  const js = 'sh.kettu/main.js'
  checkText(js, readFileSync(js, 'utf8'))
  const nativeDir = 'sh.kettu/bin'
  const bin = 'kettu-workbuddy-win32-x64.exe'
  assert.deepEqual(readdirSync(nativeDir), [bin], 'unexpected file in native output directory')
  const bytes = readFileSync(`${nativeDir}/${bin}`)
  check(bytes.subarray(0, 2).toString() === 'MZ', 'unexpected native output type')
  const metadata = execFileSync(process.env.GO || 'go', ['version', '-m', `${nativeDir}/${bin}`], { encoding: 'utf8' })
  check(!/vcs\.|[/\\]users[/\\]|\/(home|Users)\//i.test(metadata), 'machine-specific Go build metadata')
  check(!/(?:[A-Za-z]:[/\\]+Users[/\\]+|\/(?:home|Users)\/[^/]+\/)/i.test(bytes.toString('latin1')), 'absolute user path in native artifact')
  for (const entry of entries) {
    const path = entry.split('\t')[1]
    if (approvedImage.test(path) && existsSync(path)) checkPng(readFileSync(path))
  }
}

if (failures.size) {
  for (const [category, count] of failures) console.error(`${category}: ${count}`)
  process.exitCode = 1
} else {
  console.log(`Public content checks passed for ${entries.length} Git blobs${built ? ' and local build outputs' : ''}. No private values printed.`)
}
