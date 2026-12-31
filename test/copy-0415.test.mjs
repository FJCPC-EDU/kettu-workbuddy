import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = (p) => readFileSync(new URL(p, root), 'utf8')
const manifest = JSON.parse(read('plugin.json'))

test('0.5.23 copy: the relay origin is visible, pre-filled and saved once', () => {
  const settings = manifest.extensions['sh.kettu'].settings
  assert.deepEqual(settings.map((s) => s.key), ['relay_origin'])
  const origin = settings[0]
  assert.equal(origin.type, 'url')
  assert.equal(origin.default, 'http://127.0.0.1:57675')
  assert.equal(origin.required, true)
  assert.equal(origin.showWhen, undefined, 'the address must not hide behind an advanced toggle')
  assert.equal(origin.description.zh, origin.description['zh-CN'])
  for (const text of [origin.description.zh, origin.description['zh-CN'], origin.description.en]) {
    assert.ok(!/末尾加个|再点一下别处|add a "\/" at the end|click anywhere else/i.test(String(text || '')), text)
  }
  assert.ok(/保存/.test(origin.description.zh))
  assert.ok(/Save/.test(origin.description.en))
  assert.ok(/升级/.test(origin.description.zh))

  const panel = read('sh.kettu/ui/panel.js')
  for (const text of [
    "providerPortBusy: '端口被占用'",
    "needConfirmTitle: '本机转发端口被占用'",
    "needConfirmBody: '本机转发端口 {origin} 被其他程序占用，模型供应商暂时无法注入。关闭占用该端口的程序后会自动重试，无需修改插件设置。'",
    "providerPortBusy: 'Port busy'",
    "needConfirmTitle: 'Local relay port is busy'",
    "needConfirmBody: 'The local relay port {origin} is used by another program, so the model providers cannot be injected yet. Close that program and the plugin retries automatically — no plugin setting needs editing.'",
  ]) assert.ok(panel.includes(text), 'panel copy missing: ' + text.slice(0, 60))
})

test('0.5.3 about: automatic relay wording, status view and length limit', () => {
  for (const [lang, text] of Object.entries(manifest.locales)) {
    assert.ok(text.about.length <= 4000, lang + ' about too long: ' + text.about.length)
  }
  assert.ok(manifest.locales['zh-CN'].about.includes('设置 → 状态是 Kettu 原生状态视图'))
  assert.ok(manifest.locales['zh-CN'].about.includes('127.0.0.1:57675'))
  assert.ok(!manifest.locales['zh-CN'].about.includes('末尾加个 / 再点一下别处'))
  assert.ok(manifest.locales.en.about.includes("Settings → Status is Kettu's native status view"))
  assert.ok(manifest.locales.en.about.includes('127.0.0.1:57675'))
  assert.ok(!manifest.locales.en.about.includes('add a "/" at the end'))
})
