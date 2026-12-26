// Minimal DOM, timer and Kettu host stand-ins for running a custom view script in Node.
// Only what sh.kettu/ui/live-usage.js touches: elements with class/style/attrs, querySelector
// for `.class` selectors, visibilitychange events and a manual clock. Also exposes counts
// (nodes created / DOM mutations) so tests can assert that hidden or silent refreshes do no work.

export function createFakeDocument() {
  const metrics = { nodes: 0, mutations: 0, textWrites: 0, classToggles: 0 }
  let doc = null

  class ClassList {
    constructor(node) {
      this.node = node
      this.set = new Set()
    }
    add(...names) {
      for (const name of names) if (!this.set.has(name)) { this.set.add(name); metrics.mutations++; metrics.classToggles++ }
      this.node._className = [...this.set].join(' ')
    }
    remove(...names) {
      for (const name of names) if (this.set.has(name)) { this.set.delete(name); metrics.mutations++; metrics.classToggles++ }
      this.node._className = [...this.set].join(' ')
    }
    toggle(name, force) {
      const on = force === undefined ? !this.set.has(name) : !!force
      if (on === this.set.has(name)) return on
      if (on) this.set.add(name)
      else this.set.delete(name)
      metrics.mutations++
      metrics.classToggles++
      this.node._className = [...this.set].join(' ')
      return on
    }
    contains(name) {
      return this.set.has(name)
    }
  }

  class Node {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase()
      this.children = []
      this.parentNode = null
      this.attrs = new Map()
      this.listeners = new Map()
      this.style = {}
      this.dataset = {}
      this.classList = new ClassList(this)
      this._className = ''
      this._text = ''
      this._hidden = false
      this._disabled = false
      metrics.nodes++
    }
    get className() { return this._className }
    set className(value) {
      this._className = String(value)
      this.classList.set = new Set(this._className.split(/\s+/).filter(Boolean))
      metrics.mutations++
    }
    get textContent() { return this._text }
    set textContent(value) {
      this._text = String(value === undefined || value === null ? '' : value)
      metrics.mutations++
      metrics.textWrites++
    }
    get innerHTML() { return this._html || '' }
    set innerHTML(value) { this._html = String(value) }
    get hidden() { return this._hidden }
    set hidden(value) { this._hidden = !!value; metrics.mutations++ }
    get disabled() { return this._disabled }
    set disabled(value) { this._disabled = !!value; metrics.mutations++ }
    get childElementCount() { return this.children.length }
    get value() { return this._value === undefined ? (this.attrs.get('value') || '') : this._value }
    set value(v) { this._value = String(v === undefined || v === null ? '' : v); this.attrs.set('value', this._value); metrics.mutations++ }
    get files() { return this._files || [] }
    set files(v) { this._files = v }
    click() { this.dispatch('click', { type: 'click' }) }
    setAttribute(key, value) {
      if (key === 'class') { this.className = value; return }
      this.attrs.set(key, String(value))
      if (key === 'id') this.id = String(value)
      metrics.mutations++
    }
    getAttribute(key) {
      if (key === 'class') return this._className
      return this.attrs.has(key) ? this.attrs.get(key) : null
    }
    removeAttribute(key) {
      this.attrs.delete(key)
      metrics.mutations++
    }
    append(...items) {
      for (const item of items) {
        if (item === undefined || item === null || item === false) continue
        if (typeof item === 'string' || typeof item === 'number') { this._text += String(item); metrics.mutations++; continue }
        if (item.nodeType === 3) { this._text += item.data; metrics.mutations++; continue }
        if (item.parentNode) item.parentNode.removeChild(item)
        item.parentNode = this
        this.children.push(item)
        metrics.mutations++
      }
    }
    appendChild(item) { this.append(item); return item }
    removeChild(item) {
      const i = this.children.indexOf(item)
      if (i >= 0) { this.children.splice(i, 1); item.parentNode = null; metrics.mutations++ }
    }
    replaceChildren(...items) {
      for (const child of this.children) child.parentNode = null
      this.children = []
      this._text = ''
      metrics.mutations++
      this.append(...items)
    }
    insertBefore(item, ref) {
      if (item.parentNode) item.parentNode.removeChild(item)
      const i = this.children.indexOf(ref)
      if (i >= 0) { this.children.splice(i, 0, item); item.parentNode = this }
      else { this.children.push(item); item.parentNode = this }
      metrics.mutations++
    }
    replaceWith(item) {
      const parent = this.parentNode
      if (!parent) return
      const i = parent.children.indexOf(this)
      if (i < 0) return
      this.parentNode = null
      item.parentNode = parent
      parent.children[i] = item
      metrics.mutations++
    }
    remove() {
      if (!this.parentNode) return
      this.parentNode.removeChild(this)
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || []
      list.push(fn)
      this.listeners.set(type, list)
    }
    dispatch(type, event) {
      for (const fn of this.listeners.get(type) || []) fn(event || { type: type })
    }
    click() { this.dispatch('click', { type: 'click' }) }
    focus() {}
    querySelector(selector) { return search(this, selector)[0] || null }
    querySelectorAll(selector) { return search(this, selector) }
  }

  function matches(node, selector) {
    const sel = selector.trim()
    if (sel.startsWith('.')) return sel.slice(1).split('.').every((c) => node.classList.contains(c))
    const dot = sel.indexOf('.')
    if (dot > 0) {
      const tag = sel.slice(0, dot).toUpperCase()
      return node.tagName === tag && sel.slice(dot + 1).split('.').every((c) => node.classList.contains(c))
    }
    return node.tagName === sel.toUpperCase()
  }

  function search(root, selector) {
    const selectors = String(selector).split(',').map((s) => s.trim()).filter(Boolean)
    const out = []
    const walk = (node) => {
      for (const child of node.children) {
        if (selectors.some((s) => matches(child, s))) out.push(child)
        walk(child)
      }
    }
    walk(root)
    return out
  }

  const documentElement = new Node('html')
  const app = new Node('div')
  app.id = 'app'
  app.setAttribute('id', 'app')
  documentElement.append(app)
  const docListeners = new Map()

  doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: documentElement,
    createElement(tag) { return new Node(tag) },
    createElementNS(ns, tag) { return new Node(tag) },
    createTextNode(text) { return { nodeType: 3, data: String(text), textContent: String(text) } },
    getElementById(id) {
      const target = String(id)
      let found = null
      const walk = (node) => {
        for (const child of node.children) {
          if (found) return
          if (child.id === target || child.attrs.get('id') === target) { found = child; return }
          walk(child)
        }
      }
      walk(documentElement)
      return found
    },
    querySelector(selector) { return search(documentElement, selector)[0] || null },
    querySelectorAll(selector) { return search(documentElement, selector) },
    addEventListener(type, fn) {
      const list = docListeners.get(type) || []
      list.push(fn)
      docListeners.set(type, list)
    },
    dispatch(type) {
      for (const fn of docListeners.get(type) || []) fn({ type: type })
    },
    metrics: metrics,
    resetMetrics() {
      metrics.nodes = 0
      metrics.mutations = 0
      metrics.textWrites = 0
      metrics.classToggles = 0
    },
    app: app,
  }
  return doc
}

export function createFakeClock() {
  let now = 0
  let seq = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = ++seq
      timers.set(id, { fn: fn, at: now + (Number(ms) || 0), every: 0 })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    setInterval(fn, ms) {
      const id = ++seq
      const every = Number(ms) || 1
      timers.set(id, { fn: fn, at: now + every, every: every })
      return id
    },
    clearInterval(id) { timers.delete(id) },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let nextId = null
        let nextAt = Infinity
        for (const [id, timer] of timers) {
          if (timer.at <= target && timer.at < nextAt) { nextAt = timer.at; nextId = id }
        }
        if (nextId === null) break
        const timer = timers.get(nextId)
        now = timer.at
        if (timer.every) timer.at = now + timer.every
        else timers.delete(nextId)
        timer.fn()
      }
      now = target
    },
    activeCount: () => timers.size,
  }
}

export function createFakeHost(options) {
  const opts = options || {}
  const posted = []
  let messageHandler = null
  let localeHandler = null
  let themeHandler = null
  const kettu = {
    locale: opts.locale || 'zh-CN',
    theme: { mode: opts.theme || 'dark', tokens: {} },
    postMessage(message) {
      posted.push(JSON.parse(JSON.stringify(message)))
    },
    onMessage(fn) {
      messageHandler = fn
      return () => {}
    },
    onLocale(fn) {
      localeHandler = fn
      return () => {}
    },
    onTheme(fn) {
      themeHandler = fn
      return () => {}
    },
  }
  return {
    kettu: kettu,
    posted: posted,
    emit(message) {
      if (messageHandler) messageHandler(message)
    },
    requests(type) {
      return posted.filter((m) => !type || m.type === type)
    },
    clearPosted() { posted.length = 0 },
    setLocale(locale) {
      kettu.locale = locale
      if (localeHandler) localeHandler(locale)
    },
    setTheme(mode) {
      kettu.theme.mode = mode
      if (themeHandler) themeHandler({ mode: mode })
    },
  }
}
