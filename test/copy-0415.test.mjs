import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = (p) => readFileSync(new URL(p, root), 'utf8')
const manifest = JSON.parse(read('plugin.json'))

test('0.4.15 copy: relay origin confirmation is colloquial and says inject instead of save', () => {
  const desc = manifest.extensions['sh.kettu'].settings.find((s) => s.key === 'relay_origin').description
  assert.equal(desc.zh, desc['zh-CN'])
  assert.equal(desc.zh, '已经帮你填好，不用自己输。在插件页「设置」里给地址末尾加个 /，再点一下别处，模型就会自动注入到 Kettu（Kettu 要你亲手改一次本机地址，才放行 WorkBuddy 模型供应商访问插件的本机转发；端口固定，地址不会变）。如果 WorkBuddy 面板里显示的是别的地址，就填面板里的那个。其他设置都在左侧栏 WorkBuddy 面板里。')
  assert.equal(desc.en, 'Already filled in — no need to type it. On the plugin page → Settings, add a "/" at the end of the address and click anywhere else; the models are injected into Kettu automatically. Kettu asks you to edit this loopback address once before the WorkBuddy provider may reach the plugin relay; the port is pinned so the address does not change. If the WorkBuddy panel shows another origin, paste that one instead. All other settings are in the WorkBuddy panel (sidebar → WorkBuddy → Settings).')
  for (const text of [desc.zh, desc.en]) {
    assert.ok(!/保存|Save|确认本机|confirm the loopback/i.test(text), text)
    assert.ok(/末尾加个 \/|add a "\/" at the end/.test(text), text)
  }

  const panel = read('sh.kettu/ui/panel.js')
  for (const text of [
    "providerWaitingConfirm: '待注入'",
    "needConfirmTitle: '还差一步，模型才能注入'",
    "needConfirmBody: '本机转发已经开好了（{origin}）。打开 市场 → WorkBuddy → 设置，在「本机模型转发地址」末尾加个 /，再点一下别处，模型就会自动注入到 Kettu。'",
    "providerWaitingConfirm: 'Not injected yet'",
    "needConfirmTitle: 'One step left to inject the models'",
    "needConfirmBody: 'The local relay is already running at {origin}. Open Marketplace → WorkBuddy → Settings, add a \"/\" at the end of \"Loopback model relay origin\", then click anywhere else — the models are injected into Kettu automatically.'",
  ]) assert.ok(panel.includes(text), 'panel copy missing: ' + text.slice(0, 60))
  for (const old of ['待确认本机地址', 'Confirm loopback address', '还需一次性确认本机转发地址', 'One-time loopback address confirmation left', '直接点一次保存即可', 'just click Save once']) {
    assert.ok(!panel.includes(old), 'old copy remains in panel.js: ' + old)
  }

  const main = read('sh.kettu/main.js')
  assert.ok(main.includes("'（打开 市场 → WorkBuddy → 设置，在「本机模型转发地址」末尾加个 / 再点一下别处，就会自动注入：'"), 'status output still uses the old save wording')
  assert.ok(!main.includes('请在插件页保存一次本机模型转发地址'))

  const readme = read('README.md')
  assert.ok(readme.includes('末尾加个 `/`，再点一下别处'), 'README should explain the colloquial add-slash flow')
  assert.ok(!readme.includes('按回车，保存后插件立刻自动注入'))
})

test('0.4.15 about: status page wording, native view and length limit', () => {
  for (const [lang, text] of Object.entries(manifest.locales)) {
    assert.ok(text.about.length <= 4000, lang + ' about too long: ' + text.about.length)
  }
  assert.ok(manifest.locales['zh-CN'].about.includes('设置 → 状态是 Kettu 原生状态视图'))
  assert.ok(manifest.locales['zh-CN'].about.includes('末尾加个 / 再点一下别处，模型就会自动注入'))
  assert.ok(manifest.locales.en.about.includes("Settings → Status is Kettu's native status view"))
  assert.ok(manifest.locales.en.about.includes('add a "/" at the end and click elsewhere, models inject automatically'))
})
