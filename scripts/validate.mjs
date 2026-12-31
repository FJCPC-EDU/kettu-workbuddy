// Checks the package against Kettu's plugin rules before installing or publishing.
// Run: node scripts/validate.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const fail = (message) => errors.push(message)

const manifestPath = join(root, 'plugin.json')
if (!existsSync(manifestPath)) fail('plugin.json is missing')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const ext = manifest.extensions && manifest.extensions['sh.kettu']

// The dev install, source archive and preview must all describe the same build.
const read = file => readFileSync(join(root, file), 'utf8')
const pkg = JSON.parse(read('package.json'))
const listing = JSON.parse(read('.kettu/listing.json'))
if (pkg.name !== manifest.name || pkg.version !== manifest.version) fail('package and manifest disagree')
for (const [file, marker] of [
  ['src/00-core.js', "const WB_VERSION = '" + manifest.version + "'"],
  ['native/cmd/kettu-workbuddy/main.go', 'const version = "' + manifest.version + '"'],
  ['scripts/preview.mjs', "version: '" + manifest.version + "'"],
  ['README.md', pkg.name + ' ' + manifest.version],
  ['CHANGELOG.md', '## ' + manifest.version],
]) if (!read(file).includes(marker)) fail(file + ' does not reference the manifest version')
for (const tag of ['zh-CN', 'en']) {
  const local = manifest.locales?.[tag]
  if (!local || local.title !== listing.locales?.[tag]?.name || local.description !== listing.locales?.[tag]?.description ||
      local.title !== ext?.title?.[tag] || local.description !== ext?.description?.[tag]) fail('inconsistent listing for ' + tag)
}
for (const file of listing.screenshots || []) {
  if (!/^\.kettu\/screenshots\/[a-z-]+\.png$/.test(file) || !existsSync(join(root, file))) fail('invalid listing screenshot ' + file)
}

if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(manifest.name || '') || manifest.name.includes('--') || manifest.name.includes('..')) fail('manifest.name is not a valid plugin name')
if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) fail('manifest.version must be semver')
if (!manifest.description || manifest.description.length > 2000) fail('manifest.description is required and at most 2000 characters')
const displayWidth = (text) => [...String(text || '')].reduce((n, ch) => n + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\u2018-\u201f\u2026]/.test(ch) ? 2 : 1), 0)
for (const [locale, entry] of Object.entries(manifest.locales || {})) {
  if (!entry || typeof entry !== 'object') { fail(`manifest.locales.${locale} must be an object`); continue }
  if (entry.title && displayWidth(entry.title) > 60) fail(`manifest.locales.${locale}.title is wider than 60`)
  if (!entry.description || entry.description.length > 2000 || displayWidth(entry.description) > 60) fail(`manifest.locales.${locale}.description must be present and fit within 60 display width`)
  if (typeof entry.about === 'string' && entry.about.length > 4000) fail(`manifest.locales.${locale}.about exceeds 4000 characters (${entry.about.length})`)
}
if (manifest.$schema !== 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json' && manifest.$schema !== 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json') fail('manifest.$schema is not the Agent Plugins schema')
if (!ext || ext.format !== 1 || ext.api !== 1) fail('extensions["sh.kettu"] needs format 1 and api 1')

const files = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (dir === root && ['.git', 'tmp', 'node_modules'].includes(name)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full)
    else files.push(relative(root, full).split(sep).join('/'))
  }
}
walk(root)
const packageFiles = files
const totalBytes = packageFiles.reduce((sum, f) => sum + statSync(join(root, f)).size, 0)
if (packageFiles.length > 2000) fail('package holds more than 2000 files')
if (totalBytes > 50 * 1024 * 1024) fail('package is larger than 50 MB')

const script = String(ext.script || '').replace(/^\.\//, '')
if (!script || !files.includes(script)) fail(`script ${ext.script} is missing`)
if (existsSync(join(root, script)) && statSync(join(root, script)).size > 8 * 1024 * 1024) fail('script is larger than 8 MB')
if (existsSync(join(root, script))) {
  const source = readFileSync(join(root, script), 'utf8')
  if (!source.includes("const WB_VERSION = '" + manifest.version + "'")) fail('built script version mismatch')
  if (process.platform === 'win32' && ext.native?.programs?.some(p => p.platform === 'win32' && p.path) &&
      !source.includes('const WB_NATIVE_BUNDLED = true')) fail('build the Windows companion before the script')
  for (const banned of ['require(', 'import ', 'process.env', 'localStorage', 'document.', 'window.']) {
    if (banned === 'document.' || banned === 'window.') continue // these belong to the custom view page, not the script
    if (source.includes(banned)) fail(`script contains sandbox-forbidden text: ${banned}`)
  }
}

const allowedPermissions = new Set([
  'network:copilot.tencent.com', 'network:www.workbuddy.ai', 'network:www.codebuddy.cn',
  'background', 'providers.register', 'system.open', 'system.notify', 'system.clipboard',
  'tools', 'network.listen', 'network.custom', 'extensions.register',
  // Tier 3 (0.5.0): the native companion (kettu-workbuddy-win32-x64.exe). High risk; users see Kettu's
  // "brings its own program" notice and an update that changes the program waits for their agreement.
  'native'
])
for (const permission of ext.permissions || []) {
  if (!allowedPermissions.has(permission)) fail(`unexpected permission ${permission}`)
}
if (new Set(ext.permissions).size !== allowedPermissions.size) fail('missing required permission')
if (!Array.isArray(ext.permissions) || ext.permissions.length > 64) fail('permissions must be a list of at most 64')

const iconPath = join(root, 'assets', 'icon.png')
if (!existsSync(iconPath)) fail('assets/icon.png is missing')
else {
  const icon = readFileSync(iconPath)
  const png = icon.length > 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => icon[i] === b)
  const size = png ? [icon.readUInt32BE(16), icon.readUInt32BE(20)] : null
  if (!size || size[0] !== size[1] || size[0] < 256 || size[0] > 1024) fail('assets/icon.png must be a square PNG, 256 to 1024 pixels a side')
  if (icon.length > 512 * 1024) fail('assets/icon.png is larger than 512 KB')
}

const viewIds = new Set()
const views = ext.views || []
if (views.length > 16) fail('at most 16 views')
for (const view of views) {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(view.id || '')) fail(`invalid view id ${view.id}`)
  if (viewIds.has(view.id)) fail(`duplicate view id ${view.id}`)
  viewIds.add(view.id)
  if (!['list', 'detail', 'form', 'actions', 'page', 'custom'].includes(view.kind)) fail(`invalid view kind for ${view.id}`)
  if (view.pane && view.page) fail(`view ${view.id} cannot be both pane and page`)
}
for (const view of views) {
  if (view.kind !== 'custom') continue
  const entry = String(view.entry || '').replace(/^\.\//, '')
  if (!entry.startsWith('sh.kettu/ui/') || !files.includes(entry)) fail(`custom view ${view.id} entry ${view.entry} is missing`)
  if (!views.some((other) => other.id === view.fallback && other.kind !== 'custom')) fail(`custom view ${view.id} fallback ${view.fallback} is not a non-custom view`)
}
let uiBytes = 0
for (const file of packageFiles) if (file.startsWith('sh.kettu/ui/')) uiBytes += statSync(join(root, file)).size
if (uiBytes > 5 * 1024 * 1024) fail('sh.kettu/ui/ is larger than 5 MB')

const toolNames = new Set()
for (const tool of ext.tools || []) {
  if (!/^[a-z][a-z0-9_]{0,23}$/.test(tool.name) || toolNames.has(tool.name)) fail(`invalid tool name ${tool.name}`)
  toolNames.add(tool.name)
  if (!tool.description || tool.description.length > 4000) fail(`tool ${tool.name} needs a description`)
  const schema = tool.inputSchema
  if (!schema || schema.type !== 'object' || !schema.properties) fail(`tool ${tool.name} needs an object inputSchema`)
  else {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (!['string', 'number', 'integer', 'boolean'].includes(prop.type)) fail(`tool ${tool.name} argument ${key} has an unsupported type`)
      for (const field of Object.keys(prop)) if (!['type', 'description', 'enum', 'minimum', 'maximum'].includes(field)) fail(`tool ${tool.name} argument ${key} has unsupported field ${field}`)
    }
    for (const key of Object.keys(schema)) if (!['type', 'properties', 'required'].includes(key)) fail(`tool ${tool.name} schema has unsupported field ${key}`)
  }
}
if ((ext.tools || []).length && !(ext.permissions || []).includes('tools')) fail('tools need the tools permission')

const slotIds = new Set()
for (const slot of ext.slots || []) {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(slot.id || '') || slotIds.has(slot.id)) fail(`invalid slot id ${slot.id}`)
  slotIds.add(slot.id)
  if (!['sidebar.page', 'statusbar.item', 'composer.action', 'message.action', 'topbar.action', 'menu.item'].includes(slot.slot)) fail(`unsupported slot ${slot.slot}`)
  if (slot.view && !viewIds.has(slot.view)) fail(`slot ${slot.id} names unknown view ${slot.view}`)
}
if (!(ext.slots || []).some((s) => s.slot === 'sidebar.page')) fail('a sidebar.page slot is required for the left sidebar entry')

const settingKeys = new Set()
for (const setting of ext.settings || []) {
  if (setting.type === 'section') continue
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(setting.key || '') || settingKeys.has(setting.key)) fail(`invalid setting key ${setting.key}`)
  settingKeys.add(setting.key)
  if (!['boolean', 'string', 'select', 'url', 'secret', 'text', 'number', 'multiselect', 'folder', 'file', 'model', 'agent', 'shortcut', 'color', 'date'].includes(setting.type)) fail(`setting ${setting.key} has an unsupported type`)
  if (setting.type === 'secret' && 'default' in setting) fail(`secret setting ${setting.key} cannot have a default`)
}
if ((ext.settings || []).length > 64) fail('at most 64 settings')

// ---- Tier 3 native companion (0.5.0) -----------------------------------------
const native = ext.native
if (native) {
  if (!(ext.permissions || []).includes('native')) fail('extensions["sh.kettu"].native requires the native permission')
  if (!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(native.source || '')) fail('native.source must be https://github.com/<owner>/<repo>')
  if (native.start !== undefined && !['auto', 'demand'].includes(native.start)) fail('native.start must be auto or demand')
  if (native.headless !== undefined && typeof native.headless !== 'boolean') fail('native.headless must be a boolean')
  if (!Array.isArray(native.programs) || native.programs.length === 0) fail('native.programs must list at least one program')
  else {
    const seen = new Set()
    for (const program of native.programs) {
      const pair = program.platform + ' ' + program.arch
      if (seen.has(pair)) fail('native.programs lists ' + pair + ' twice')
      seen.add(pair)
      if (!['win32', 'darwin', 'linux'].includes(program.platform)) fail('native program platform ' + program.platform)
      if (!['x64', 'arm64', 'universal'].includes(program.arch)) fail('native program arch ' + program.arch)
      if (typeof program.path === 'string') {
        const rel = program.path.replace(/^\.\//, '')
        if (!existsSync(join(root, rel))) fail('native program file is missing: ' + program.path)
        else if (!/^sh\.kettu\/bin\//.test(rel)) fail('native program path should live under sh.kettu/bin/: ' + program.path)
      } else if (typeof program.url === 'string') {
        if (!/^https:\/\/github\.com\//.test(program.url)) fail('native program url must be a GitHub release URL')
        if (!/^[0-9a-f]{64}$/.test(program.sha256 || '')) fail('native program sha256 must be 64 lowercase hex digits')
        if (!Number.isInteger(program.size) || program.size < 1 || program.size > 209715200) fail('native program size must be 1..209715200')
      } else fail('native program needs path (local builds) or url/sha256/size (releases)')
    }
  }
} else if ((ext.permissions || []).includes('native')) {
  fail('native permission requires extensions["sh.kettu"].native.programs')
}

// Secret-looking literals must not be in the package.
const secretPattern = /(?:^|[\s"'=])sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/m
for (const file of packageFiles) {
  if (file === 'plugin.json') continue
  if (!/\.(js|mjs|json|html|css|md|txt)$/.test(file)) continue
  const text = readFileSync(join(root, file), 'utf8')
  if (secretPattern.test(text)) fail(`possible credential literal in ${file}`)
}

if (errors.length) {
  console.error('validate failed:')
  for (const error of errors) console.error(' - ' + error)
  process.exit(1)
}
console.log(`validate ok: ${manifest.name} ${manifest.version}, ${packageFiles.length} files, ${Math.round(totalBytes / 1024)} KB, ${views.length} views, ${(ext.tools || []).length} tools, ${(ext.settings || []).length} settings entries${native ? ', native programs: ' + native.programs.map((p) => p.platform + '-' + p.arch + ' ' + (p.path || p.url)).join(', ') : ''}`)
