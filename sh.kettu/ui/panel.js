// kettu-workbuddy panel — runs inside Kettu's custom view frame.
// It has no network and no storage of its own: everything goes through
// kettu.postMessage / kettu.onMessage to the plugin script (src/70-panel.js).
// All text from the script is inserted with textContent, never as HTML.

const STR = {
  zh: {
    refresh: '刷新',
    tabAccounts: '账号',
    tabTasks: '任务',
    tabProvider: '模型',
    tabLog: '记录',
    headlineNone: '未添加账号',
    headline: '{alive}/{total} 个账号可用',
    headlineBusy: '正在执行…',
    statAccounts: '账号',
    statAlive: '可用',
    statChecked: '今日已签到',
    statCredits: '积分合计',
    addCn: '添加国内版账号',
    addIntl: '添加国际版账号',
    checkinAll: '一键签到',
    refreshAll: '刷新余额',
    accountSection: '账号',
    pendingSection: '等待登录',
    pendingHint: '已在浏览器打开登录页，完成登录后会自动添加账号。',
    pendingHintClosed: '请在浏览器中打开下面的登录地址完成登录。',
    openBrowser: '在浏览器打开',
    cancel: '取消',
    loginWaiting: '等待在浏览器完成登录…',
    noAccountsTitle: '还没有 WorkBuddy 账号',
    noAccountsDesc: '点击上方按钮添加一个 WorkBuddy 国内版或 WorkBuddy AI 国际版账号。登录在浏览器中完成，令牌只保存在本机。',
    refreshAccount: '刷新',
    checkinOne: '签到',
    relogin: '重新登录',
    remove: '移除',
    confirmRemove: '移除账号 {name}？',
    credits: '积分',
    streak: '连登 {n} 天',
    checkedToday: '今日已签到',
    notCheckedToday: '今日未签到',
    noActivity: '当前没有签到活动',
    checkinIneligible: '今日不可签到',
    checkinFailed: '今日签到失败',
    expired: '已过期',
    normal: '正常',
    enterprise: '企业',
    tokenValidUntil: '登录有效至 {time}',
    neverChecked: '今日未签到',
    privacyNote: '账号令牌只保存在本机插件存储中，不会显示在面板、日志或通知里。',
    tasksTitle: '执行任务',
    tasksHint: '会向 WorkBuddy 上报模拟客户端事件；分享技能与开盲盒会消耗积分或成长能量，默认关闭，可在面板「设置」里开启。',
    taskAll: '执行全部',
    taskTasks: '成长任务',
    taskSweep: '补领奖励',
    taskActivity: '连登活跃',
    taskTravel: '猫猫旅行',
    taskBonus: '连登福利',
    taskCompensation: '官方补偿',
    taskNight: '夜猫子任务',
    taskCodePlaceholder: '任务码，例如 chat_5 或 black_cat',
    taskCodeRun: '执行单任务',
    needAccount: '请先添加账号，或重新登录已过期的账号。',
    jobTitle: '最近一次执行',
    jobRunning: '进行中',
    jobDone: '完成',
    jobPartial: '部分成功',
    jobFailed: '失败',
    jobInterrupted: '已中断',
    jobEmpty: '还没有执行记录。',
    scheduleTitle: '定时',
    scheduleCheckin: '自动签到',
    scheduleTasks: '自动任务',
    scheduleOn: '开启',
    scheduleOff: '关闭',
    scheduleNext: '下次 {day} {clock}（北京时间）',
    scheduleToday: '今天',
    scheduleTomorrow: '明天',
    options: '选项',
    optSkillShare: '自动分享技能',
    optBuddyAuto: '旅行后自动开盲盒',
    providerTitle: '模型供应商',
    providerHint: '安装后即向 Kettu 注入 WorkBuddy 模型供应商；未登录时是占位模型，登录后自动写入模型目录。在 Kettu 的 设置 → 模型供应商 里为智能体开启后生效。',
    providerRegistered: '已注入',
    providerNotRegistered: '未注入',
    providerPlaceholderLogin: '已注入（等待登录）',
    providerPlaceholderNone: '已注入（未勾选模型）',
    providerWaitingConfirm: '待确认本机地址',
    providerOff: '未启用',
    providerFailed: '注入失败',
    models: '已注入模型',
    modelSource: '模型来源',
    sourceCatalog: '账号模型目录',
    sourceStatic: '内置列表',
    catalogAt: '目录更新',
    endpoint: '接口地址',
    syncCatalog: '同步模型目录',
    providerLimit: '转发方式：插件在本机开一个 OpenAI 兼容接口，Kettu 的模型供应商指向它。你向这个模型发消息时，插件用已登录账号的令牌把请求包装成官方客户端的请求再发到 WorkBuddy，并原样转发回答。',
    providerModelsNote: '模型列表优先使用已登录账号读取的 /v3/config 目录，读取失败时使用内置列表。',
    modelPickTitle: '选择要让 Kettu 看到的模型',
    modelPickHint: '点选模型即可切换是否写入 Kettu；按模型开发商分组，可搜索和筛选。',
    modelSearchPh: '搜索模型名称或 ID…',
    modelSearchClear: '清除搜索',
    modelFilterAll: '全部',
    modelFilterSelected: '仅所选',
    modelFilterNewest: '每系最新',
    modelFilterFree: '仅免费',
    modelAll: '全选',
    modelNone: '全不选',
    modelCollapse: '收起列表',
    modelExpand: '展开列表',
    modelEmpty: '没有匹配的模型',
    modelClearFilters: '清除筛选',
    modelCount: '已选 {n} / {total}',
    modelCountNone: '未选择模型',
    modelNonePicked: '未选模型（Kettu 只看到占位模型）',
    modelTagNew: '新',
    modelTagPromo: '限时',
    modelFree: '免费',
    context: '上下文',
    modelSaved: '模型选择已保存',
    modelSelectNone: '未选择任何模型（Kettu 将只看到占位模型）',
    modelLoginFirst: '登录账号后这里会列出该版本的全部模型，可点选。',
    devNames: {
      deepseek: 'DeepSeek',
      qwen: 'Qwen',
      moonshot: '月之暗面',
      zhipu: '智谱',
      minimax: 'MiniMax',
      xiaomi: '小米',
      stepfun: '阶跃星辰',
      openai: 'OpenAI',
      google: 'Google',
      xai: 'xAI',
      anthropic: 'Anthropic',
      other: '其他',
    },
    needConfirmTitle: '还需一次性确认本机转发地址',
    needConfirmBody: 'Kettu 要求由你确认本机地址才允许供应商访问插件监听。请打开插件页（市场 → WorkBuddy → 设置），「本机模型转发地址」已预填为 {origin}，直接点一次保存即可；保存后会自动注入。',
    relayRunning: '本机转发已启动：{origin}',
    relayStopped: '本机转发尚未启动',
    failReason: '原因：{reason}',
    tabSettings: '设置',
    settingsTitle: '设置',
    settingsHint: '所有日常设置都在这里（保存在插件存储中）；插件页只剩一个预填好的「本机模型转发地址」。',
    secAuto: '自动任务',
    secOptions: '选项',
    secGeneral: '通知与模型',
    setAutoCheckin: '每日自动签到',
    setAutoCheckinDesc: '每天在下方时间（北京时间）为每个可用账号签到一次。',
    setCheckinTime: '签到时间',
    setCheckinTimePh: 'HH:MM，例如 09:05',
    setAutoTasks: '自动执行成长任务',
    setAutoTasksDesc: '到下方时段时为每个可用账号执行一轮任务（会向 WorkBuddy 上报模拟客户端事件）。',
    setTaskTimes: '任务时段（北京时间，多个用逗号分隔）',
    setTaskTimesPh: '例如 09:15,21:15',
    setSkillShare: '自动分享技能给好友',
    setSkillShareDesc: '为 skill_share 任务创建真实分享渠道；默认关闭，仍可单独执行该任务。',
    setBuddyAuto: '旅行后自动开 Buddy 盲盒',
    setBuddyAutoDesc: '会消耗成长能量；默认关闭。',
    setNotify: '系统通知',
    setNotifyDesc: '签到 / 任务完成、需要重新登录时发送通知。',
    setRegisterProviders: '向 Kettu 注入 WorkBuddy 模型供应商',
    setRegisterProvidersDesc: '关闭后会从 Kettu 移除 WorkBuddy 供应商，重新打开即恢复注入。',
    saveSettings: '保存设置',
    resetDefaults: '恢复默认',
    settingsSaved: '设置已保存',
    timeInvalid: '时间格式应为 HH:MM，多个用逗号分隔，例如 09:15,21:15',
    logTitle: '运行记录',
    logEmpty: '还没有记录。',
    clearLog: '清空记录',
    logUnknownAccount: '系统',
    close: '关闭',
    requestFailed: '请求失败',
    openedLogin: '已在浏览器打开登录页',
  },
  en: {
    refresh: 'Refresh',
    tabAccounts: 'Accounts',
    tabTasks: 'Tasks',
    tabProvider: 'Models',
    tabLog: 'Log',
    headlineNone: 'No account yet',
    headline: '{alive}/{total} accounts ready',
    headlineBusy: 'Running…',
    statAccounts: 'Accounts',
    statAlive: 'Ready',
    statChecked: 'Checked in today',
    statCredits: 'Total credits',
    addCn: 'Add China account',
    addIntl: 'Add International account',
    checkinAll: 'Check in all',
    refreshAll: 'Refresh balances',
    accountSection: 'Accounts',
    pendingSection: 'Waiting for sign-in',
    pendingHint: 'The sign-in page was opened in your browser. The account is added once you finish signing in.',
    pendingHintClosed: 'Open the sign-in address below in your browser and finish signing in.',
    openBrowser: 'Open in browser',
    cancel: 'Cancel',
    loginWaiting: 'Waiting for the browser sign-in…',
    noAccountsTitle: 'No WorkBuddy account yet',
    noAccountsDesc: 'Use the buttons above to add a WorkBuddy (China) or WorkBuddy AI (International) account. Sign-in happens in your browser and tokens stay on this computer.',
    refreshAccount: 'Refresh',
    checkinOne: 'Check in',
    relogin: 'Sign in again',
    remove: 'Remove',
    confirmRemove: 'Remove account {name}?',
    credits: 'Credits',
    streak: '{n} day streak',
    checkedToday: 'Checked in today',
    notCheckedToday: 'Not checked in today',
    noActivity: 'No check-in activity',
    checkinIneligible: 'Not eligible today',
    checkinFailed: 'Check-in failed today',
    expired: 'Expired',
    normal: 'Active',
    enterprise: 'Enterprise',
    tokenValidUntil: 'Sign-in valid until {time}',
    neverChecked: 'Not checked in today',
    privacyNote: 'Tokens stay in the plugin storage on this computer and never appear in the panel, log or notifications.',
    tasksTitle: 'Run tasks',
    tasksHint: 'Reports simulated client events to WorkBuddy. Sharing a skill and opening Buddy boxes spend credits or growth energy, so both are off by default and can be turned on in this panel\'s Settings tab.',
    taskAll: 'Run all',
    taskTasks: 'Growth tasks',
    taskSweep: 'Claim only',
    taskActivity: 'Activity streak',
    taskTravel: 'Cat travel',
    taskBonus: 'Streak benefits',
    taskCompensation: 'Compensation',
    taskNight: 'Night task',
    taskCodePlaceholder: 'Task code, such as chat_5 or black_cat',
    taskCodeRun: 'Run one task',
    needAccount: 'Add an account first, or sign in again to an expired one.',
    jobTitle: 'Last run',
    jobRunning: 'Running',
    jobDone: 'Done',
    jobPartial: 'Partly done',
    jobFailed: 'Failed',
    jobInterrupted: 'Interrupted',
    jobEmpty: 'No run yet.',
    scheduleTitle: 'Schedule',
    scheduleCheckin: 'Auto check-in',
    scheduleTasks: 'Auto tasks',
    scheduleOn: 'On',
    scheduleOff: 'Off',
    scheduleNext: 'Next {day} {clock} (Beijing time)',
    scheduleToday: 'today',
    scheduleTomorrow: 'tomorrow',
    options: 'Options',
    optSkillShare: 'Auto share skill',
    optBuddyAuto: 'Open Buddy boxes after travel',
    providerTitle: 'Model providers',
    providerHint: 'The WorkBuddy providers are injected into Kettu right after install: a placeholder model until you sign in, then the real catalogue. Enable them for an agent in Settings → Model providers.',
    providerRegistered: 'Injected',
    providerNotRegistered: 'Not injected',
    providerPlaceholderLogin: 'Injected (waiting for sign-in)',
    providerPlaceholderNone: 'Injected (no model ticked)',
    providerWaitingConfirm: 'Confirm loopback address',
    providerOff: 'Off',
    providerFailed: 'Injection failed',
    models: 'Injected models',
    modelSource: 'Model source',
    sourceCatalog: 'Account catalogue',
    sourceStatic: 'Built-in list',
    catalogAt: 'Catalogue updated',
    endpoint: 'Endpoint',
    syncCatalog: 'Sync catalogue',
    providerLimit: 'How it works: the plugin runs an OpenAI-compatible loopback relay and Kettu\'s WorkBuddy provider points at it. Chats to that model are wrapped as the official desktop client\'s request and relayed to WorkBuddy.',
    providerModelsNote: 'The model list comes from a signed-in account\'s /v3/config catalogue when available, else from the built-in list.',
    modelPickTitle: 'Choose the models Kettu should see',
    modelPickHint: 'Click a model to toggle whether it is written to Kettu; grouped by developer, with search and filters.',
    modelSearchPh: 'Search model name or ID…',
    modelSearchClear: 'Clear search',
    modelFilterAll: 'All',
    modelFilterSelected: 'Selected',
    modelFilterNewest: 'Latest per vendor',
    modelFilterFree: 'Free only',
    modelAll: 'Select all',
    modelNone: 'Select none',
    modelCollapse: 'Collapse list',
    modelExpand: 'Expand list',
    modelEmpty: 'No matching models',
    modelClearFilters: 'Clear filters',
    modelCount: '{n} / {total} selected',
    modelCountNone: 'No model selected',
    modelNonePicked: 'No model selected (Kettu only sees a placeholder model)',
    modelTagNew: 'New',
    modelTagPromo: 'Limited',
    modelFree: 'Free',
    context: 'Context',
    modelSaved: 'Model selection saved',
    modelSelectNone: 'No model selected (Kettu only sees a placeholder model)',
    modelLoginFirst: 'After you sign in, every model of this build appears here to pick.',
    devNames: {
      deepseek: 'DeepSeek',
      qwen: 'Qwen',
      moonshot: 'Moonshot AI',
      zhipu: 'Zhipu AI',
      minimax: 'MiniMax',
      xiaomi: 'Xiaomi',
      stepfun: 'StepFun',
      openai: 'OpenAI',
      google: 'Google',
      xai: 'xAI',
      anthropic: 'Anthropic',
      other: 'Other',
    },
    needConfirmTitle: 'One-time loopback address confirmation left',
    needConfirmBody: 'Kettu asks you to confirm the loopback address before the provider may reach the plugin listener. Open the plugin page (Marketplace → WorkBuddy → settings): "Loopback model relay origin" is prefilled with {origin}; just click Save once and the providers are injected.',
    relayRunning: 'Loopback relay is running at {origin}',
    relayStopped: 'Loopback relay is not running',
    failReason: 'Reason: {reason}',
    tabSettings: 'Settings',
    settingsTitle: 'Settings',
    settingsHint: 'All day-to-day settings live here in the plugin storage; the plugin page keeps only the prefilled relay origin setting.',
    secAuto: 'Automatic tasks',
    secOptions: 'Options',
    secGeneral: 'Notifications and models',
    setAutoCheckin: 'Daily check-in',
    setAutoCheckinDesc: 'Check in every usable account once a day at the time below (Beijing time).',
    setCheckinTime: 'Check-in time',
    setCheckinTimePh: 'HH:MM, such as 09:05',
    setAutoTasks: 'Run growth tasks automatically',
    setAutoTasksDesc: 'Run a task round for every usable account at the times below (reports simulated client events).',
    setTaskTimes: 'Task times (Beijing time, comma separated)',
    setTaskTimesPh: 'such as 09:15,21:15',
    setSkillShare: 'Auto share a skill',
    setSkillShareDesc: 'Creates a real share channel for the skill_share task; off by default.',
    setBuddyAuto: 'Open Buddy boxes after travel',
    setBuddyAutoDesc: 'Spends growth energy; off by default.',
    setNotify: 'System notifications',
    setNotifyDesc: 'Tell when check-in or tasks finished, or an account needs signing in again.',
    setRegisterProviders: 'Inject WorkBuddy model providers into Kettu',
    setRegisterProvidersDesc: 'Turning it off removes the WorkBuddy providers from Kettu; turning it on injects them again.',
    saveSettings: 'Save settings',
    resetDefaults: 'Restore defaults',
    settingsSaved: 'Settings saved',
    timeInvalid: 'Times must be HH:MM, comma separated, such as 09:15,21:15',
    logTitle: 'Run log',
    logEmpty: 'Nothing logged yet.',
    clearLog: 'Clear log',
    logUnknownAccount: 'System',
    close: 'Close',
    requestFailed: 'Request failed',
    openedLogin: 'Opened the sign-in page in your browser',
  },
}

const ICONS = {
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.7"/><path d="M20 5v6h-6"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M8 5.5v13l11-6.5z"/>',
  gift: '<path d="M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-7"/><path d="M2 8h20v4H2z"/><path d="M12 8v12"/><path d="M12 8S9.5 3.5 7 4.5 8 8 12 8Zm0 0s2.5-4.5 5-3.5S16 8 12 8Z"/>',
  flame: '<path d="M12 3s5 4.2 5 9a5 5 0 0 1-10 0c0-1.7.8-3.1 1.7-4.2.3 1.2 1 2 1.8 2.2C10.2 7.5 11 5 12 3Z"/>',
  map: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/>',
  shield: '<path d="M12 3 5 6v5c0 4.4 3 8 7 10 4-2 7-5.6 7-10V6z"/><path d="m9 12 2.2 2.2L15 10.5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>',
  login: '<path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4"/><path d="M10 8l4 4-4 4M14 12H3"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3M14 9l2 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.4 2.6 2.6L16 9.5"/>',
  alert: '<path d="M12 4 3 20h18z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
}

const state = {
  snap: null,
  tab: 'accounts',
  taskCode: '',
  startingLogin: false,
  polling: new Map(),
  refreshing: new Set(),
  clearingLog: false,
  confirmRemove: '',
  prefsDraft: null,
  prefsDirty: false,
  savingPrefs: false,
  savingModels: false,
  rendering: false,
  modelQuery: {},
  modelFilter: {},
  modelCollapsed: {},
}

const lang = () => ((kettu.locale || 'zh-CN').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en')

function t(key, vars) {
  let text = (STR[lang()][key] !== undefined ? STR[lang()][key] : STR.zh[key] !== undefined ? STR.zh[key] : key)
  if (vars) for (const k of Object.keys(vars)) text = text.split('{' + k + '}').join(String(vars[k]))
  return text
}

function el(tag, attrs) {
  const node = document.createElement(tag)
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key]
      if (value === undefined || value === null || value === false) continue
      if (key === 'class') node.className = value
      else if (key === 'text') node.textContent = value
      else if (key === 'on') {
        for (const ev of Object.keys(value)) node.addEventListener(ev, value[ev])
      } else if (key === 'disabled') node.disabled = !!value
      else node.setAttribute(key, value === true ? '' : String(value))
    }
  }
  for (let i = 2; i < arguments.length; i++) {
    const child = arguments[i]
    if (child === undefined || child === null || child === false) continue
    if (Array.isArray(child)) node.append.apply(node, child.filter(Boolean))
    else node.append(child)
  }
  return node
}

function icon(name, size) {
  const span = document.createElement('span')
  span.className = 'icon'
  const px = size || 16
  span.innerHTML =
    '<svg viewBox="0 0 24 24" width="' + px + '" height="' + px + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (ICONS[name] || '') +
    '</svg>'
  return span
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n
}

function fmtTime(ms) {
  if (!ms) return '—'
  const d = new Date(ms)
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

function fmtDate(ms) {
  const d = new Date(ms)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

function bjToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

let toastTimer = null
function showToast(message, tone) {
  const box = document.getElementById('toast')
  if (!box) return
  box.textContent = String(message || '')
  box.className = 'toast' + (tone ? ' ' + tone : '')
  box.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    box.hidden = true
  }, 4200)
}

function post(message) {
  kettu.postMessage(message)
}

// ---- derived data ----------------------------------------------------------

function accountCheckedToday(a) {
  return !!(a.checkin && a.checkin.day === bjToday() && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done' || (a.checkin.source === 'upstream' && a.checkin.outcome === 'done')))
}

function checkinText(a) {
  const rec = a.checkin
  if (!rec || rec.day !== bjToday()) return t('notCheckedToday')
  if (rec.outcome === 'claimed') return t('checkedToday') + (rec.credit ? ' +' + rec.credit : '') + (rec.streak ? ' · ' + t('streak', { n: rec.streak }) : '')
  if (rec.outcome === 'done') return t('checkedToday') + (rec.credit ? ' +' + rec.credit : '')
  if (rec.outcome === 'inactive') return t('noActivity')
  if (rec.outcome === 'ineligible') return t('checkinIneligible')
  if (rec.outcome === 'failed') return t('checkinFailed')
  return t('notCheckedToday')
}

function canAct() {
  const snap = state.snap
  return !!(snap && !snap.busy && snap.accounts.some((a) => !a.expired))
}

function jobStateLabel(job) {
  if (!job) return ''
  switch (job.state) {
    case 'running':
      return t('jobRunning')
    case 'done':
      return t('jobDone')
    case 'partial':
      return t('jobPartial')
    case 'failed':
      return t('jobFailed')
    case 'interrupted':
      return t('jobInterrupted')
    default:
      return String(job.state || '')
  }
}

function actionLabel(action) {
  const map = {
    all: 'taskAll',
    tasks: 'taskTasks',
    sweep: 'taskSweep',
    activity: 'taskActivity',
    travel: 'taskTravel',
    bonus: 'taskBonus',
    compensation: 'taskCompensation',
    night: 'taskNight',
    task: 'taskCodeRun',
  }
  return t(map[action] || 'tabTasks')
}

function jobHeadline(job) {
  if (!job) return ''
  if (job.kind === 'checkin') return t('tabAccounts') + ' · ' + t('checkinAll')
  if (job.kind === 'refresh') return t('refreshAll')
  return actionLabel(job.action)
}

// ---- render: header & tabs -------------------------------------------------

function renderHeader() {
  const snap = state.snap
  document.getElementById('version').textContent = snap ? 'v' + snap.version : ''
  const title = document.getElementById('title')
  title.textContent = lang() === 'zh' ? 'WorkBuddy' : 'WorkBuddy'
  const headline = document.getElementById('headline')
  if (!snap) headline.textContent = '…'
  else if (snap.busy) headline.textContent = t('headlineBusy')
  else if (!snap.accounts.length) headline.textContent = t('headlineNone')
  else headline.textContent = t('headline', { alive: snap.accounts.filter((a) => !a.expired).length, total: snap.accounts.length })

  const refresh = document.getElementById('refresh-btn')
  refresh.title = t('refresh')
  refresh.setAttribute('aria-label', t('refresh'))
  refresh.replaceChildren(icon('refresh', 16))
  if (snap && snap.busy) refresh.classList.add('spinning')
  else refresh.classList.remove('spinning')
}

function renderTabs() {
  const snap = state.snap
  const tabs = [
    ['accounts', 'user', 'tabAccounts', snap ? snap.accounts.length : 0],
    ['tasks', 'list', 'tabTasks', snap && snap.job && snap.job.state === 'running' ? '•' : 0],
    ['provider', 'layers', 'tabProvider', snap ? Object.keys(snap.providers || {}).filter((k) => snap.providers[k].registered).length : 0],
    ['settings', 'gear', 'tabSettings', 0],
    ['log', 'clock', 'tabLog', 0],
  ]
  for (const [id, ic, labelKey, count] of tabs) {
    const btn = document.getElementById('tab-' + id)
    btn.setAttribute('aria-selected', state.tab === id ? 'true' : 'false')
    const kids = [icon(ic, 14), el('span', { text: t(labelKey) })]
    if (count) kids.push(el('span', { class: 'count', text: String(count) }))
    btn.replaceChildren.apply(btn, kids)
  }
  for (const name of ['accounts', 'tasks', 'provider', 'settings', 'log']) {
    const panel = document.getElementById('panel-' + name)
    if (name === state.tab) panel.removeAttribute('hidden')
    else panel.setAttribute('hidden', '')
  }
}

function renderJobBanner() {
  const snap = state.snap
  const banner = document.getElementById('job-banner')
  const job = snap && snap.job
  if (!snap || !snap.busy || !job) {
    banner.hidden = true
    banner.replaceChildren()
    return
  }
  banner.hidden = false
  banner.replaceChildren(
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'job-text', text: jobHeadline(job) }),
    el('span', { class: 'job-progress', text: job.progress.done + '/' + job.progress.total }),
  )
}

// ---- render: accounts ------------------------------------------------------

function renderLoginCard(login) {
  const status = state.polling.get(login.id) || 'waiting'
  const card = el(
    'div',
    { class: 'card login-card' },
    el(
      'div',
      { class: 'login-head' },
      el('span', { class: 'badge accent', text: login.siteName }),
      el('span', { text: t('pendingSection') }),
    ),
    el('div', { class: 'login-url', text: login.url || '' }),
    el(
      'div',
      { class: 'login-status' },
      el('span', { class: 'pulse', 'aria-hidden': 'true' }),
      el('span', { text: t('loginWaiting') }),
    ),
    el(
      'div',
      { class: 'account-actions' },
      el('button', {
        class: 'btn small',
        type: 'button',
        on: {
          click: () => {
            post({ type: 'login.open', id: login.id })
          },
        },
      }, icon('login', 14), el('span', { text: t('openBrowser') })),
      el('button', {
        class: 'btn small ghost',
        type: 'button',
        on: {
          click: () => {
            post({ type: 'login.cancel', id: login.id })
          },
        },
      }, el('span', { text: t('cancel') })),
    ),
  )
  return card
}

function renderAccountCard(a) {
  const expired = !!a.expired
  const badges = [
    el('span', { class: 'badge ' + (a.intl ? 'info' : 'accent'), text: a.siteShort }),
    expired
      ? el('span', { class: 'badge danger', text: t('expired') })
      : el('span', { class: 'badge success', text: t('normal') }),
  ]
  if (a.enterprise) badges.push(el('span', { class: 'badge warning', text: t('enterprise') + (a.enterpriseName ? ' · ' + a.enterpriseName : '') }))

  const meta = []
  if (a.credits) meta.push(el('span', null, el('b', { text: String(a.credits.total) }), ' ' + t('credits')))
  if (a.streak) meta.push(el('span', { text: t('streak', { n: a.streak.days }) }))
  meta.push(el('span', { class: accountCheckedToday(a) ? 'ok' : '', text: checkinText(a) }))
  if (a.expiresAt) meta.push(el('span', { text: t('tokenValidUntil', { time: fmtDate(a.expiresAt) }) }))

  const actions = []
  const busy = state.refreshing.has(a.id)
  actions.push(
    el('button', {
      class: 'btn small',
      type: 'button',
      disabled: busy || (state.snap && state.snap.busy),
      on: {
        click: () => {
          state.refreshing.add(a.id)
          post({ type: 'account.refresh', id: a.id })
          render()
        },
      },
    }, icon('refresh', 14), el('span', { text: busy ? '…' : t('refreshAccount') })),
  )
  if (!expired) {
    actions.push(
      el('button', {
        class: 'btn small',
        type: 'button',
        disabled: state.snap && state.snap.busy,
        on: {
          click: () => {
            post({ type: 'checkin.run', id: a.id })
          },
        },
      }, icon('check', 14), el('span', { text: t('checkinOne') })),
    )
  }
  actions.push(
    el('button', {
      class: 'btn small',
      type: 'button',
      disabled: state.startingLogin || (state.snap && state.snap.busy),
      on: {
        click: () => {
          state.startingLogin = true
          post({ type: 'login.start', site: a.site })
          render()
        },
      },
    }, icon('login', 14), el('span', { text: t('relogin') })),
  )
  const confirming = state.confirmRemove === a.id
  actions.push(
    el('button', {
      class: 'btn small' + (confirming ? ' danger' : ''),
      type: 'button',
      on: {
        click: () => {
          // Two-step removal: a page cannot use confirm(), so the button asks once more inline.
          if (state.confirmRemove === a.id) {
            state.confirmRemove = ''
            post({ type: 'account.remove', id: a.id })
          } else {
            state.confirmRemove = a.id
            render()
          }
        },
      },
    }, el('span', { text: confirming ? t('confirmRemove', { name: a.name }) : t('remove') })),
  )

  return el(
    'article',
    { class: 'card account-card' },
    el('div', { class: 'account-head' }, el('span', { class: 'account-name', text: a.name }), badges),
    el('div', { class: 'account-meta' }, meta),
    a.lastError ? el('div', { class: 'account-error', text: a.lastError }) : null,
    el('div', { class: 'account-actions' }, actions),
  )
}

function renderAccounts(panel) {
  const snap = state.snap
  const kids = []
  const accounts = snap.accounts
  const alive = accounts.filter((a) => !a.expired).length
  const checked = accounts.filter(accountCheckedToday).length
  const credited = accounts.filter((a) => a.credits)
  const total = credited.reduce((sum, a) => sum + (Number(a.credits.total) || 0), 0)

  kids.push(
    el(
      'div',
      { class: 'stats' },
      el('div', { class: 'stat' }, el('div', { class: 'stat-value', text: String(accounts.length) }), el('div', { class: 'stat-label', text: t('statAccounts') })),
      el('div', { class: 'stat' }, el('div', { class: 'stat-value', text: String(alive) }), el('div', { class: 'stat-label', text: t('statAlive') })),
      el('div', { class: 'stat' }, el('div', { class: 'stat-value', text: checked + '/' + accounts.length }), el('div', { class: 'stat-label', text: t('statChecked') })),
      el('div', { class: 'stat' }, el('div', { class: 'stat-value', text: credited.length ? String(Math.round(total * 100) / 100) : '—' }), el('div', { class: 'stat-label', text: t('statCredits') })),
    ),
  )

  const busy = !!snap.busy
  kids.push(
    el(
      'div',
      { class: 'btn-row' },
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: busy || state.startingLogin,
        on: {
          click: () => {
            state.startingLogin = true
            post({ type: 'login.start', site: 'workbuddy' })
            render()
          },
        },
      }, icon('login', 14), el('span', { text: t('addCn') })),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: busy || state.startingLogin,
        on: {
          click: () => {
            state.startingLogin = true
            post({ type: 'login.start', site: 'workbuddy-ai' })
            render()
          },
        },
      }, icon('login', 14), el('span', { text: t('addIntl') })),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: busy || !alive,
        on: {
          click: () => post({ type: 'checkin.run' }),
        },
      }, icon('check', 14), el('span', { text: t('checkinAll') })),
      el('button', {
        class: 'btn ghost',
        type: 'button',
        disabled: busy || !alive,
        on: {
          click: () => post({ type: 'refresh.run' }),
        },
      }, icon('refresh', 14), el('span', { text: t('refreshAll') })),
    ),
  )

  if (snap.logins && snap.logins.length) {
    kids.push(el('h2', { class: 'section-title', text: t('pendingSection') }))
    for (const login of snap.logins) kids.push(renderLoginCard(login))
  }

  kids.push(el('h2', { class: 'section-title', text: t('accountSection') }))
  if (!accounts.length) {
    kids.push(
      el(
        'div',
        { class: 'empty' },
        el('span', { class: 'empty-icon' }, icon('user', 20)),
        el('div', { class: 'empty-title', text: t('noAccountsTitle') }),
        el('div', { class: 'empty-desc', text: t('noAccountsDesc') }),
      ),
    )
  } else {
    const cards = el('div', { class: 'cards' })
    for (const a of accounts) cards.append(renderAccountCard(a))
    kids.push(cards)
  }
  kids.push(el('p', { class: 'hint', text: t('privacyNote') }))
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: tasks ---------------------------------------------------------

const TASK_ACTIONS = [
  { id: 'all', icon: 'play', primary: true },
  { id: 'tasks', icon: 'check' },
  { id: 'sweep', icon: 'gift' },
  { id: 'activity', icon: 'flame' },
  { id: 'travel', icon: 'map' },
  { id: 'bonus', icon: 'star' },
  { id: 'compensation', icon: 'shield' },
  { id: 'night', icon: 'moon' },
]

function renderJobCard(job) {
  const card = el('div', { class: 'card' })
  card.append(
    el(
      'div',
      { class: 'job-state' },
      el('span', { class: 'badge ' + (job.state === 'done' ? 'success' : job.state === 'failed' ? 'danger' : job.state === 'running' ? 'info' : 'warning'), text: jobStateLabel(job) }),
      el('span', { class: 'hint', text: (job.kind === 'checkin' ? t('checkinAll') : job.kind === 'refresh' ? t('refreshAll') : actionLabel(job.action)) + ' · ' + (job.finishedAt ? fmtTime(job.finishedAt) : fmtTime(job.startedAt)) }),
    ),
  )
  if (job.message) card.append(el('p', { class: 'job-msg', text: job.message }))
  if (job.results && job.results.length) {
    const list = el('div', { class: 'result-list' })
    for (const r of job.results) {
      list.append(
        el(
          'div',
          { class: 'result' + (r.ok ? '' : ' fail') },
          el('span', { class: 'result-mark' }, icon(r.ok ? 'checkCircle' : 'alert', 15)),
          el(
            'div',
            { class: 'result-body' },
            el('div', { class: 'result-name', text: (r.accountName || '') + (r.siteShort ? ' · ' + r.siteShort : '') }),
            el('div', { class: 'result-text', text: r.text || '' }),
          ),
        ),
      )
    }
    card.append(list)
  }
  return card
}

function renderTasks(panel) {
  const snap = state.snap
  const kids = []
  const usable = snap.accounts.filter((a) => !a.expired)
  const disabled = snap.busy || !usable.length

  kids.push(el('h2', { class: 'section-title', text: t('tasksTitle') }))
  const grid = el('div', { class: 'action-grid' })
  for (const item of TASK_ACTIONS) {
    grid.append(
      el(
        'button',
        {
          class: 'action-btn' + (item.primary ? ' primary' : ''),
          type: 'button',
          disabled: disabled,
          on: {
            click: () => post({ type: 'tasks.run', action: item.id }),
          },
        },
        icon(item.icon, 15),
        el('span', { text: actionLabel(item.id) }),
      ),
    )
  }
  kids.push(grid)

  const input = el('input', {
    class: 'input',
    type: 'text',
    placeholder: t('taskCodePlaceholder'),
    'aria-label': t('taskCodePlaceholder'),
    maxlength: '64',
    value: state.taskCode,
  })
  input.addEventListener('input', () => {
    state.taskCode = input.value
  })
  const form = el(
    'form',
    { class: 'inline-form' },
    input,
    el('button', { class: 'btn', type: 'submit', disabled: disabled }, el('span', { text: t('taskCodeRun') })),
  )
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const code = String(state.taskCode || '').trim()
    if (!code) return
    post({ type: 'tasks.run', action: 'task', task: code })
  })
  kids.push(form)
  if (!usable.length) kids.push(el('p', { class: 'hint', text: t('needAccount') }))
  kids.push(el('p', { class: 'hint', text: t('tasksHint') }))

  kids.push(el('h2', { class: 'section-title', text: t('jobTitle') }))
  kids.push(snap.job ? renderJobCard(snap.job) : el('div', { class: 'note' }, el('p', { text: t('jobEmpty') })))

  // schedule summary
  const s = snap.settings
  const rows = []
  rows.push(
    el('span', { class: 'badge ' + (s.autoCheckin ? 'success' : ''), text: t('scheduleCheckin') + ' · ' + (s.autoCheckin ? t('scheduleOn') : t('scheduleOff')) }),
    el('span', { class: 'hint', text: s.checkinTimes.length ? s.checkinTimes.join('、') : '—' }),
  )
  if (snap.schedule && snap.schedule.nextCheckin) {
    rows.push(el('span', { class: 'hint', text: t('scheduleNext', { day: snap.schedule.nextCheckin.at - snap.now < 20 * 3600 * 1000 ? t('scheduleToday') : t('scheduleTomorrow'), clock: snap.schedule.nextCheckin.clock }) }))
  }
  kids.push(el('h2', { class: 'section-title', text: t('scheduleTitle') }))
  kids.push(el('div', { class: 'card' }, el('div', { class: 'btn-row' }, rows)))
  const rows2 = [
    el('span', { class: 'badge ' + (s.autoTasks ? 'success' : ''), text: t('scheduleTasks') + ' · ' + (s.autoTasks ? t('scheduleOn') : t('scheduleOff')) }),
    el('span', { class: 'hint', text: s.taskTimesList.length ? s.taskTimesList.join('、') : '—' }),
  ]
  kids.push(el('div', { class: 'card' }, el('div', { class: 'btn-row' }, rows2)))

  kids.push(el('h2', { class: 'section-title', text: t('options') }))
  kids.push(
    el(
      'div',
      { class: 'card' },
      el(
        'div',
        { class: 'btn-row' },
        el('span', { class: 'badge ' + (s.skillShare ? 'success' : ''), text: t('optSkillShare') + ' · ' + (s.skillShare ? t('scheduleOn') : t('scheduleOff')) }),
        el('span', { class: 'badge ' + (s.buddyAuto ? 'success' : ''), text: t('optBuddyAuto') + ' · ' + (s.buddyAuto ? t('scheduleOn') : t('scheduleOff')) }),
      ),
    ),
  )
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: provider ------------------------------------------------------

function providerStatus(p) {
  if (!p.enabled) return { text: t('providerOff'), cls: '' }
  if (!p.registered) {
    if (p.needsRelayOrigin) return { text: t('providerWaitingConfirm'), cls: 'warning' }
    return { text: t('providerFailed'), cls: 'danger' }
  }
  if (p.placeholder === 'login') return { text: t('providerPlaceholderLogin'), cls: 'info' }
  if (p.placeholder === 'no-model') return { text: t('providerPlaceholderNone'), cls: 'warning' }
  return { text: t('providerRegistered'), cls: 'success' }
}

function needsRelayConfirm(snap) {
  const providers = (snap && snap.providers) || {}
  return Object.keys(providers).some((k) => providers[k].enabled && providers[k].needsRelayOrigin)
}

// ---- model picker: grouped by developer, click-to-toggle pills --------------

const DEV_ORDER = ['deepseek', 'qwen', 'moonshot', 'zhipu', 'minimax', 'xiaomi', 'stepfun', 'openai', 'google', 'xai', 'anthropic', 'other']

function devLabel(dev) {
  const names = STR[lang()].devNames || STR.zh.devNames
  return names[dev] || names.other
}

function trimNum(n) {
  return String(Math.round(Number(n) * 100) / 100)
}

function fmtRate(n) {
  return trimNum(n) + '×'
}

function fmtCtx(n) {
  if (!(n > 0)) return ''
  if (n >= 1000000) return trimNum(n / 1000000) + 'M'
  if (n >= 1000) return trimNum(n / 1000) + 'K'
  return String(Math.round(n))
}

/** Ids currently written to Kettu: `selected === null` means every available model. */
function modelSelSet(p) {
  const all = (p.available || []).map((m) => m.id)
  if (p.selected === null || p.selected === undefined) return new Set(all)
  const saved = new Set(Array.isArray(p.selected) ? p.selected : [])
  return new Set(all.filter((id) => saved.has(id)))
}

/** Version number in a model id ("kimi-k3.2-flash" → 3.2), for the "latest per vendor" filter. */
function modelVersion(m) {
  const hit = /(?:^|[^0-9])v?(\d+)(?:\.(\d+))?/i.exec(String(m.id || ''))
  if (!hit) return null
  return Number(hit[1]) + (hit[2] ? Number('0.' + hit[2]) : 0)
}

function newestModelIds(models) {
  const best = {}
  const versions = {}
  for (const m of models) {
    const v = modelVersion(m)
    versions[m.id] = v
    const dev = m.dev || 'other'
    if (v !== null && (best[dev] === undefined || v > best[dev])) best[dev] = v
  }
  const out = new Set()
  for (const m of models) {
    const dev = m.dev || 'other'
    if (best[dev] !== undefined && versions[m.id] === best[dev]) out.add(m.id)
  }
  return out
}

function modelMatches(m, query) {
  if (!query) return true
  return [m.id, m.name, m.title, m.sub, m.desc, m.dev, devLabel(m.dev || 'other')].some(
    (x) => String(x || '').toLowerCase().indexOf(query) >= 0,
  )
}

function toggleModel(siteId, p, id) {
  if (state.savingModels) return
  const all = (p.available || []).map((m) => m.id)
  const sel = modelSelSet(p)
  if (sel.has(id)) sel.delete(id)
  else sel.add(id)
  const ids = all.filter((x) => sel.has(x))
  state.savingModels = true
  post({ type: 'models.save', site: siteId, ids: ids.length === all.length ? null : ids })
  render()
}

function modelPill(siteId, p, m, sel) {
  const on = sel.has(m.id)
  const kids = []
  if (on) kids.push(el('span', { class: 'mp-check', 'aria-hidden': 'true' }, icon('check', 12)))
  kids.push(el('span', { class: 'mp-name', text: m.title || m.name || m.id }))
  if (m.sub) kids.push(el('span', { class: 'mp-sub', text: m.sub }))
  const tags = Array.isArray(m.tags) ? m.tags : []
  if (tags.indexOf('new') >= 0) kids.push(el('span', { class: 'mp-tag new', text: t('modelTagNew') }))
  if (m.free) kids.push(el('span', { class: 'mp-rate free', text: t('modelFree') }))
  else if (typeof m.rate === 'number') kids.push(el('span', { class: 'mp-rate', text: fmtRate(m.rate) }))
  if (tags.indexOf('promo') >= 0) kids.push(el('span', { class: 'mp-tag promo', text: t('modelTagPromo') }))
  if (m.contextWindow > 0) kids.push(el('span', { class: 'mp-ctx', text: fmtCtx(m.contextWindow) }))
  const btn = el(
    'button',
    {
      class: 'mp-pill' + (on ? ' on' : ''),
      type: 'button',
      'aria-pressed': on ? 'true' : 'false',
      disabled: state.savingModels,
      on: {
        click: () => toggleModel(siteId, p, m.id),
      },
    },
    kids,
  )
  const tip = []
  const meta = []
  if (m.free) meta.push(t('modelFree'))
  else if (typeof m.rate === 'number') meta.push(fmtRate(m.rate))
  if (m.contextWindow > 0) meta.push(t('context') + ' ' + fmtCtx(m.contextWindow))
  if (meta.length) tip.push(meta.join(' · '))
  tip.push((m.title || m.name || m.id) + ' · ' + m.id)
  if (m.promoNote) tip.push(m.promoNote)
  if (m.desc) tip.push(m.desc)
  btn.title = tip.join('\n')
  return btn
}

function renderModelGroups(siteId, p, filter, query, sel) {
  const models = p.available || []
  const newest = filter === 'newest' ? newestModelIds(models) : null
  const shown = models.filter((m) => {
    if (filter === 'selected' && !sel.has(m.id)) return false
    if (filter === 'free' && !m.free) return false
    if (filter === 'newest' && !newest.has(m.id)) return false
    return modelMatches(m, query)
  })
  const wrap = el('div', { class: 'mp-list' })
  if (!shown.length) {
    wrap.append(
      el(
        'div',
        { class: 'mp-empty' },
        el('span', { text: t('modelEmpty') }),
        el('button', {
          class: 'btn small ghost',
          type: 'button',
          on: {
            click: () => {
              state.modelQuery[siteId] = ''
              state.modelFilter[siteId] = 'all'
              repaintPicker(siteId)
            },
          },
        }, el('span', { text: t('modelClearFilters') })),
      ),
    )
    return wrap
  }
  const groups = new Map()
  for (const m of shown) {
    const dev = m.dev || 'other'
    if (!groups.has(dev)) groups.set(dev, [])
    groups.get(dev).push(m)
  }
  const order = DEV_ORDER.slice()
  for (const dev of groups.keys()) if (order.indexOf(dev) < 0) order.push(dev)
  for (const dev of order) {
    const list = groups.get(dev)
    if (!list || !list.length) continue
    const pills = el('div', { class: 'mp-pills' })
    for (const m of list) pills.append(modelPill(siteId, p, m, sel))
    wrap.append(el('div', { class: 'mp-group' }, el('div', { class: 'mp-dev', text: devLabel(dev) }), pills))
  }
  return wrap
}

function renderModelPicker(siteId, p) {
  const models = p.available || []
  const sel = modelSelSet(p)
  const picked = sel.size
  const total = models.length
  const filter = state.modelFilter[siteId] || 'all'
  const query = String(state.modelQuery[siteId] || '').trim().toLowerCase()
  const collapsed = !!state.modelCollapsed[siteId]
  const wrap = el('div', { class: 'mp' })
  wrap.append(
    el(
      'div',
      { class: 'mp-head' },
      el('strong', { text: t('modelPickTitle') }),
      el('span', { class: 'mp-count', text: picked ? t('modelCount', { n: picked, total: total }) : t('modelCountNone') }),
    ),
    el('p', { class: 'hint mp-hint', text: t('modelPickHint') }),
  )
  if (collapsed) {
    const chosen = models.filter((m) => sel.has(m.id))
    wrap.append(el('div', { class: 'mp-collapsed', text: picked ? chosen.map((m) => m.title || m.name || m.id).join('、') : t('modelNonePicked') }))
  } else {
    const input = el('input', {
      class: 'mp-search-input',
      type: 'text',
      placeholder: t('modelSearchPh'),
      'aria-label': t('modelSearchPh'),
      autocomplete: 'off',
      spellcheck: 'false',
      value: state.modelQuery[siteId] || '',
    })
    const listHost = el('div', { class: 'mp-list-host' })
    const clearBtn = el('button', {
      class: 'mp-search-clear',
      type: 'button',
      'aria-label': t('modelSearchClear'),
      title: t('modelSearchClear'),
      hidden: !input.value,
    }, icon('x', 13))
    const paintList = () => {
      listHost.replaceChildren(renderModelGroups(siteId, p, filter, String(state.modelQuery[siteId] || '').trim().toLowerCase(), sel))
    }
    clearBtn.addEventListener('click', () => {
      state.modelQuery[siteId] = ''
      input.value = ''
      clearBtn.hidden = true
      paintList()
      input.focus()
    })
    input.addEventListener('input', () => {
      state.modelQuery[siteId] = input.value
      clearBtn.hidden = !input.value
      paintList()
    })
    wrap.append(el('div', { class: 'mp-search' }, icon('search', 15), input, clearBtn))

    const filters = el('div', { class: 'mp-filters', role: 'tablist' })
    for (const [id, key] of [['all', 'modelFilterAll'], ['selected', 'modelFilterSelected'], ['newest', 'modelFilterNewest'], ['free', 'modelFilterFree']]) {
      filters.append(
        el(
          'button',
          {
            class: 'mp-tab' + (filter === id ? ' active' : ''),
            type: 'button',
            role: 'tab',
            'aria-selected': filter === id ? 'true' : 'false',
            on: {
              click: () => {
                state.modelFilter[siteId] = id
                repaintPicker(siteId)
              },
            },
          },
          el('span', { text: t(key) }),
        ),
      )
    }
    wrap.append(filters)

    wrap.append(
      el(
        'div',
        { class: 'mp-actions' },
        el('button', {
          class: 'btn small',
          type: 'button',
          disabled: state.savingModels || picked === total,
          on: {
            click: () => {
              state.savingModels = true
              post({ type: 'models.save', site: siteId, ids: null })
              render()
            },
          },
        }, el('span', { text: t('modelAll') })),
        el('button', {
          class: 'btn small',
          type: 'button',
          disabled: state.savingModels || picked === 0,
          on: {
            click: () => {
              state.savingModels = true
              post({ type: 'models.save', site: siteId, ids: [] })
              render()
            },
          },
        }, el('span', { text: t('modelNone') })),
      ),
    )
    wrap.append(listHost)
    paintList()
  }
  wrap.append(
    el(
      'button',
      {
        class: 'mp-collapse',
        type: 'button',
        'aria-expanded': collapsed ? 'false' : 'true',
        on: {
          click: () => {
            state.modelCollapsed[siteId] = !collapsed
            repaintPicker(siteId)
          },
        },
      },
      el('span', { text: collapsed ? t('modelExpand') : t('modelCollapse') }),
      icon(collapsed ? 'chevronDown' : 'chevronUp', 14),
    ),
  )
  return wrap
}

function repaintPicker(siteId) {
  const snap = state.snap
  const p = snap && snap.providers ? snap.providers[siteId] : null
  const host = document.querySelector('.mp-slot[data-site="' + siteId + '"]')
  if (!host || !p) {
    render()
    return
  }
  host.replaceChildren(renderModelPicker(siteId, p))
}

function renderProvider(panel) {
  const snap = state.snap
  const kids = []
  const fwd = snap.forward || {}
  const stats = fwd.stats || {}
  const origin = (snap.relay && snap.relay.origin) || fwd.address || ''

  if (needsRelayConfirm(snap)) {
    kids.push(
      el(
        'div',
        { class: 'note warn-note' },
        el('p', { class: 'warn-title', text: t('needConfirmTitle') }),
        el('p', { text: t('needConfirmBody', { origin: origin }) }),
      ),
    )
  }

  kids.push(
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('providerTitle') }),
      el('button', {
        class: 'btn small',
        type: 'button',
        disabled: !!snap.busy,
        on: {
          click: () => post({ type: 'provider.sync' }),
        },
      }, icon('refresh', 14), el('span', { text: t('syncCatalog') })),
    ),
  )
  kids.push(el('p', { class: 'hint', text: t('providerHint') }))

  for (const siteId of ['workbuddy', 'workbuddy-ai']) {
    const p = snap.providers[siteId]
    if (!p) continue
    const status = providerStatus(p)
    const card = el('article', { class: 'card provider-card' })
    card.append(
      el(
        'div',
        { class: 'provider-head' },
        el('span', { class: 'provider-name', text: p.name }),
        el('span', { class: 'badge ' + status.cls, text: status.text }),
      ),
    )
    const dl = el('dl', { class: 'kv' })
    dl.append(el('dt', { text: t('endpoint') }), el('dd', { class: 'mono', text: p.baseUrl }))
    if (p.registered && !p.placeholder) {
      dl.append(el('dt', { text: t('models') }), el('dd', { text: String(p.models) }))
      dl.append(el('dt', { text: t('modelSource') }), el('dd', { text: p.source === 'catalog' ? t('sourceCatalog') : t('sourceStatic') }))
      if (p.catalogAt) dl.append(el('dt', { text: t('catalogAt') }), el('dd', { text: fmtTime(p.catalogAt) }))
    }
    card.append(dl)
    if (p.lastError) card.append(el('div', { class: 'account-error', text: t('failReason', { reason: p.lastError }) }))

    if (!p.enabled) {
      // Nothing to pick while provider injection is off.
    } else if (!p.hasAccounts) {
      card.append(el('p', { class: 'hint', text: t('modelLoginFirst') }))
    } else if (p.available && p.available.length) {
      card.append(el('div', { class: 'mp-slot', 'data-site': siteId }, renderModelPicker(siteId, p)))
    }
    kids.push(card)
  }
  kids.unshift(
    el(
      'div',
      { class: 'note' },
      el('p', {
        text: fwd.running
          ? t('relayRunning', { origin: origin }) + ' · ' + stats.started + (stats.lastModel ? ' · ' + stats.lastModel : '')
          : t('relayStopped'),
      }),
    ),
  )
  kids.push(el('div', { class: 'note' }, el('p', { text: t('providerModelsNote') }), el('p', { text: t('providerLimit') })))
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: settings ------------------------------------------------------

const PREF_DEFAULTS = {
  autoCheckin: true,
  checkinTime: '09:05',
  autoTasks: false,
  taskTimes: '09:15,21:15',
  skillShare: false,
  buddyAuto: false,
  notify: true,
  registerProviders: true,
}

function prefsFromSnapshot(snap) {
  const s = (snap && snap.settings) || {}
  return {
    autoCheckin: s.autoCheckin !== false,
    checkinTime: String(s.checkinTime || PREF_DEFAULTS.checkinTime),
    autoTasks: s.autoTasks === true,
    taskTimes: String(s.taskTimes || PREF_DEFAULTS.taskTimes),
    skillShare: s.skillShare === true,
    buddyAuto: s.buddyAuto === true,
    notify: s.notify !== false,
    registerProviders: s.registerProviders !== false,
  }
}

function renderSettings(panel) {
  const snap = state.snap
  if (!state.prefsDraft) state.prefsDraft = prefsFromSnapshot(snap)
  const draft = state.prefsDraft
  const kids = []
  kids.push(el('h2', { class: 'section-title', text: t('settingsTitle') }))
  kids.push(el('p', { class: 'hint', text: t('settingsHint') }))

  const toggle = (key) => {
    const box = el('input', { type: 'checkbox', checked: !!draft[key] })
    box.addEventListener('change', () => {
      draft[key] = box.checked
      state.prefsDirty = true
      render()
    })
    return box
  }
  const switchRow = (key, titleKey, descKey) =>
    el(
      'div',
      { class: 'pref-row' },
      el(
        'div',
        { class: 'pref-text' },
        el('div', { class: 'pref-title', text: t(titleKey) }),
        el('div', { class: 'pref-desc', text: t(descKey) }),
      ),
      toggle(key),
    )

  // Automatic tasks
  kids.push(el('h2', { class: 'section-title', text: t('secAuto') }))
  const autoCard = el('div', { class: 'card pref-card' })
  autoCard.append(switchRow('autoCheckin', 'setAutoCheckin', 'setAutoCheckinDesc'))
  const checkinInput = el('input', { class: 'input', type: 'text', value: draft.checkinTime, placeholder: t('setCheckinTimePh'), 'aria-label': t('setCheckinTime'), maxlength: '120' })
  checkinInput.addEventListener('input', () => {
    draft.checkinTime = checkinInput.value
    state.prefsDirty = true
  })
  autoCard.append(el('div', { class: 'pref-row pref-inline' }, el('div', { class: 'pref-text' }, el('div', { class: 'pref-title', text: t('setCheckinTime') })), checkinInput))
  autoCard.append(switchRow('autoTasks', 'setAutoTasks', 'setAutoTasksDesc'))
  const taskInput = el('input', { class: 'input', type: 'text', value: draft.taskTimes, placeholder: t('setTaskTimesPh'), 'aria-label': t('setTaskTimes'), maxlength: '200' })
  taskInput.addEventListener('input', () => {
    draft.taskTimes = taskInput.value
    state.prefsDirty = true
  })
  autoCard.append(el('div', { class: 'pref-row pref-inline' }, el('div', { class: 'pref-text' }, el('div', { class: 'pref-title', text: t('setTaskTimes') })), taskInput))
  kids.push(autoCard)

  // Options
  kids.push(el('h2', { class: 'section-title', text: t('secOptions') }))
  const optCard = el('div', { class: 'card pref-card' })
  optCard.append(switchRow('skillShare', 'setSkillShare', 'setSkillShareDesc'))
  optCard.append(switchRow('buddyAuto', 'setBuddyAuto', 'setBuddyAutoDesc'))
  kids.push(optCard)

  // Notifications and models
  kids.push(el('h2', { class: 'section-title', text: t('secGeneral') }))
  const genCard = el('div', { class: 'card pref-card' })
  genCard.append(switchRow('notify', 'setNotify', 'setNotifyDesc'))
  genCard.append(switchRow('registerProviders', 'setRegisterProviders', 'setRegisterProvidersDesc'))
  kids.push(genCard)

  const save = () => {
    const res1 = /^[0-9]{1,2}:[0-9]{2}(\s*[,，;；]\s*[0-9]{1,2}:[0-9]{2})*\s*$/.test(String(draft.checkinTime || '').trim())
    const res2 = /^[0-9]{1,2}:[0-9]{2}(\s*[,，;；]\s*[0-9]{1,2}:[0-9]{2})*\s*$/.test(String(draft.taskTimes || '').trim())
    if (!res1 || !res2) {
      showToast(t('timeInvalid'), 'error')
      return
    }
    state.savingPrefs = true
    state.prefsDirty = false
    post({ type: 'prefs.save', prefs: Object.assign({}, draft) })
    render()
  }
  const reset = () => {
    state.prefsDraft = Object.assign({}, PREF_DEFAULTS)
    state.prefsDirty = true
    render()
  }
  const actions = el(
    'div',
    { class: 'btn-row' },
    el('button', { class: 'btn primary', type: 'button', disabled: state.savingPrefs, on: { click: save } }, icon('check', 14), el('span', { text: t('saveSettings') })),
    el('button', { class: 'btn ghost', type: 'button', disabled: state.savingPrefs, on: { click: reset } }, el('span', { text: t('resetDefaults') })),
  )
  kids.push(actions)
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: log -----------------------------------------------------------

function renderLog(panel) {
  const snap = state.snap
  const kids = []
  kids.push(
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('logTitle') }),
      el('button', {
        class: 'btn small ghost',
        type: 'button',
        disabled: state.clearingLog || !snap.log.length,
        on: {
          click: () => {
            state.clearingLog = true
            post({ type: 'log.clear' })
          },
        },
      }, el('span', { text: t('clearLog') })),
    ),
  )
  if (!snap.log.length) {
    kids.push(el('div', { class: 'note' }, el('p', { text: t('logEmpty') })))
  } else {
    const list = el('div', { class: 'log-list' })
    for (const entry of snap.log) {
      const d = new Date(entry.at || Date.now())
      const time = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
      list.append(
        el(
          'div',
          { class: 'log-row ' + (entry.level || 'info') },
          el('span', { class: 'log-time', text: time }),
          el('span', { class: 'log-dot', 'aria-hidden': 'true' }),
          el(
            'span',
            { class: 'log-text' },
            entry.accountName ? el('span', { class: 'log-account', text: entry.accountName }) : null,
            document.createTextNode(String(entry.text || '')),
          ),
        ),
      )
    }
    kids.push(list)
  }
  panel.replaceChildren.apply(panel, kids)
}

// ---- render all ------------------------------------------------------------

function render() {
  if (!state.snap) return
  renderHeader()
  renderTabs()
  renderJobBanner()
  renderAccounts(document.getElementById('panel-accounts'))
  renderTasks(document.getElementById('panel-tasks'))
  renderProvider(document.getElementById('panel-provider'))
  renderSettings(document.getElementById('panel-settings'))
  renderLog(document.getElementById('panel-log'))
}

// ---- login polling ---------------------------------------------------------

function syncPolling() {
  const logins = (state.snap && state.snap.logins) || []
  const ids = new Set(logins.map((l) => l.id))
  for (const id of [...state.polling.keys()]) if (!ids.has(id)) state.polling.delete(id)
  for (const id of ids) if (!state.polling.has(id)) state.polling.set(id, 'waiting')
  if (!logins.length && pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  } else if (logins.length && !pollTimer) {
    pollTimer = setInterval(pollOnce, 1500)
  }
}

let pollTimer = null
function pollOnce() {
  if (document.hidden) return
  const logins = (state.snap && state.snap.logins) || []
  for (const login of logins) {
    if (state.polling.get(login.id) === 'inflight') continue
    state.polling.set(login.id, 'inflight')
    post({ type: 'login.poll', id: login.id })
  }
}

// ---- messages from the script ---------------------------------------------

kettu.onMessage((msg) => {
  if (!msg || typeof msg !== 'object') return
  switch (msg.type) {
    case 'snapshot': {
      state.snap = msg.data
      state.startingLogin = false
      state.refreshing.clear()
      state.clearingLog = false
      state.savingPrefs = false
      state.savingModels = false
      if (!state.prefsDirty) state.prefsDraft = prefsFromSnapshot(msg.data)
      syncPolling()
      render()
      break
    }
    case 'job': {
      if (state.snap) {
        state.snap.job = msg.job
        state.snap.busy = msg.job && msg.job.state === 'running'
        render()
      }
      break
    }
    case 'login.started': {
      state.startingLogin = false
      showToast(t('openedLogin'), 'ok')
      render()
      break
    }
    case 'login.pending': {
      if (msg.id) state.polling.set(msg.id, 'waiting')
      break
    }
    case 'login.done': {
      if (msg.id) state.polling.delete(msg.id)
      break
    }
    case 'login.error': {
      if (msg.id) state.polling.delete(msg.id)
      showToast(msg.message || t('requestFailed'), 'error')
      break
    }
    case 'login.gone':
    case 'login.expired': {
      state.polling.clear()
      break
    }
    case 'toast': {
      showToast(msg.message, msg.tone === 'ok' ? 'ok' : msg.tone === 'error' ? 'error' : '')
      break
    }
    case 'error': {
      state.startingLogin = false
      state.clearingLog = false
      state.savingPrefs = false
      state.savingModels = false
      showToast(msg.message || t('requestFailed'), 'error')
      render()
      break
    }
    default:
      break
  }
})

kettu.onLocale(() => {
  render()
})

// ---- wiring ----------------------------------------------------------------

function switchTab(tab) {
  state.tab = tab
  render()
}

for (const name of ['accounts', 'tasks', 'provider', 'settings', 'log']) {
  document.getElementById('tab-' + name).addEventListener('click', () => switchTab(name))
}

document.getElementById('refresh-btn').addEventListener('click', () => {
  if (!state.snap) return
  if (state.snap.accounts.some((a) => !a.expired)) post({ type: 'refresh.run' })
  else post({ type: 'snapshot' })
})

// The script does not know that a page opened, so the page speaks first.
post({ type: 'hello' })
