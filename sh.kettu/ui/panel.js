// kettu-workbuddy panel — runs inside Kettu's custom view frame.
// It has no network and no storage of its own: everything goes through
// kettu.postMessage / kettu.onMessage to the plugin script (src/70-panel.js).
// All text from the script is inserted with textContent, never as HTML.
// Routing, filters, task and log interactions adapted from niyouqianma/workbuddy2api-hub
// v2.8.9–v2.9.6, MIT Copyright (c) 2026. See THIRD_PARTY_NOTICES.md.

const STR = {
  zh: {
    liveModel: '模型', liveStatus: '状态', liveTime: '时间', liveElapsed: '耗时', liveResult: '结果', liveUsage: '↑输入 ↓输出',
    refresh: '刷新',
    tabAccounts: '账号', tabUsage: '用量',
    tabLive: '实时', liveAll: '全部', liveDone: '成功', liveFailed: '失败', liveRunning: '进行中', liveLimited: '限流', liveClear: '清空记录', liveEmpty: '还没有请求记录', liveRecent: '最近', liveTotal: '最近请求', liveCredits: '积分', liveNoCredits: '积分未返回', liveDelta: '余额差估算', liveUpstream: '上游返回', liveDetails: '请求详情', livePrepare: '准备', liveRoute: '路由', liveOpen: '上游连接', liveResponse: '响应中', liveComplete: '完成', liveHeaders: '等待响应头', liveInterrupted: '已中断', liveTokens: '输入 / 输出 / 总 tokens', liveSummary: '消息 / 工具 / max tokens', liveEnded: '结束时间', liveExpired: '授权未通过', liveChina: '国内版', liveIntl: '国际版', livePending: '待路由',
    nonChatChina: 'WorkBuddy 国内版', nonChatIntl: 'WorkBuddy AI 国际版',
    liveRouteTitle: '请求路由', liveRouteClient: 'KETTU / 客户端', liveRouteModel: '模型', liveRouteSite: '版本', liveRouteAccount: '账号', liveRouteResult: '结果', liveRoutePick: '选择一条请求查看路由、耗时拆解与上下文组成', liveRouteResolved: '解析为 {model}',
    liveLimitLabel: '保留条数', liveLimitHint: '实时页最多保留最近多少条请求记录（{min}–{max}），默认 200；修改后立即生效并保存。', liveLimitApply: '应用', liveLimitRange: '请输入 {min}–{max} 之间的整数', liveLimitSaved: '实时记录将保留最近 {n} 条', liveLimitUnit: '条',
    usageTabTitle: '今日用量', usageTabHint: '按北京时间自然日统计每个账号与每个模型消耗的积分（含图片、改图、视频、语音合成与转写、文本嵌入），以及调用次数与 tokens。积分来自上游返回或余额差估算；未返回积分的调用只计入次数，不编造数值。', usageAccountsTitle: '按账号', usageModelsTitle: '按模型', usageKindsTitle: '按类型', usageSourceTitle: '来源',
    usageTotalCredits: '今日积分', usageTotalCalls: '调用次数', usageTotalTokens: 'Tokens', usageMediaCredits: '非聊天模型积分', usageMediaCalls: '非聊天调用', usageEstimated: '含估算 {n}', usageNoData: '今日还没有消耗记录', usageNoDataDesc: '向 WorkBuddy 聊天模型或图片 / 视频 / 语音 / 嵌入模型发起请求后，这里会按账号与模型统计用量。', usageNoCredits: '未返回积分', usageCallsUnit: '{n} 次', usageTokensUnit: '{n} tok', usageCreditsUnit: '{n} 积分', usageEstTag: '估', usageSourceHttp: '本机 HTTP', usageSourceMcp: 'MCP', usageHistoryTitle: '最近 {n} 天', usageModelMedia: '非聊天', usageKindChat: '聊天', usageKindImage: '图片', usageKindVideo: '视频', usageKindTts: '语音合成', usageKindAsr: '语音转写', usageKindEmbedding: '嵌入', usageKindMessages: 'Messages', usageKindResponses: 'Responses', usageCreditHintModel: '模型积分 + 调用次数 + tokens', usageCreditHintAccount: '账号积分 + 调用次数',

    liveKpiTotal: '请求数', liveKpiSuccess: '成功', liveKpiFailed: '失败', liveKpiRunning: '进行中', liveKpiRate: '成功率', liveKpiAvg: '平均耗时', liveKpiCredits: '累计积分',
    liveHourTitle: '最近 24 小时请求', liveHourTip: '{h}:00 · 成功 {ok} · 失败 {fail}', liveModelMix: '模型分布', liveModelCalls: '{n} 次', liveModelOther: '其他 {n} 个', liveModelEmpty: '暂无可统计的模型请求', liveChartRows: '最近 {n} 条记录', statSparkTip: '{h}:00 · {n} 次请求',
    liveTimingTitle: '时间花在哪里', liveTimingDetail: '阶段明细', liveTimingPrepare: '准备 / 路由', liveTimingOpen: '上游连接', liveTimingFirstByte: '首字节', liveTimingStream: '流式输出', liveTimingTotal: '完成（总耗时）', liveTimingMissing: '该记录没有阶段耗时（旧版本记录）', liveTimingFailed: '失败', liveTimingWaiting: '进行中',
    liveContextTitle: '上下文窗口', liveCtxSystem: '系统提示词', liveCtxTools: '工具定义', liveCtxToolResults: '工具结果', liveCtxConversation: '对话内容', liveCtxEstimated: '估算', liveCtxEmpty: '暂无上下文统计', liveCtxTotal: '估算总量', liveCtxUpstream: '上游 prompt_tokens', liveCtxMeta: '{messages} 条消息 · {tools} 个工具', liveCtxPrivacy: '仅记录各分类估算 token 数与条数，不保存对话正文。',
    tabTasks: '任务',
    tasksTitle: '任务中心',
    tasksRefresh: '刷新任务',
    tasksEmpty: '今天没有可做的任务',
    tasksDone: '已完成',
    tasksHideNote: '按 WorkBuddy 返回的进度展示。需本人完成的任务，请在官方应用中操作后刷新。',
    tasksReward: '奖励 {credit} 积分',
    tasksProgress: '进度 {current}/{target}',
    tasksBusy: '处理中…',
    tasksUpdated: '更新于 {time}',
    pinComposer: '固定到输入框下方',
    pinComposerHint: '关闭后输入框下方不再显示 WorkBuddy 积分条',
    keyBadge: 'API Key',
    keyNoCredits: '积分未知（API Key 账号）',
    tabProvider: '模型',
    tabRouting: '路由调度',
    tabLog: '记录',
    headlineNone: '未登录 WorkBuddy',
    headline: '{alive}/{total} 个账号参与路由',
    headlineBusy: '正在执行…',
    statAccounts: '账号',
    statAlive: '模型路由',
    statRoutingSub: '手动停用 {n}',
    statChecked: '今日已签到',
    statCredits: '积分合计',
    statUsedToday: '今日已用积分（合计）', statUsedTodayEst: '含估算 {n}', statUsedTodayCount: '{n} 次',
    bootLoading: '正在加载…',
    login: '登录 WorkBuddy',
    loginSite: 'WorkBuddy 版本',
    loginIntro: '在浏览器中完成一次 WorkBuddy 官方授权，模型与任务共用这次登录。可用功能取决于账号权限。',
    addAccount: '添加账号',
    addAccountHint: '需要更多账号时，可在浏览器中授权另一个 WorkBuddy 账号。',
    signedIn: '已登录',
    routeManualTitle: '指定账号', routeManualPick: '请选择账号', routeOrder: '顺序', routeWeight: '权重',
    routeManualNote: '请选择已启用的账号。未指定账号的版本不会处理模型请求。',
    routingHint: '账号开关立即生效，只影响模型请求。已开始输出的请求不会切换账号。',
    refreshSite: '刷新模型目录', refreshSiteBusy: '刷新中…', injectedLabel: '{name} 已注入', notInjectedLabel: '{name} 未注入',
    checkinJob: '签到任务',
    refreshAll: '刷新余额',
    accountSection: '账号',
    loginStarting: '正在打开 WorkBuddy 授权页…',
    pendingSection: '等待授权',
    pendingHint: '请在浏览器中完成 WorkBuddy 授权。完成后账号会自动更新。',
    pendingAccount: '请在浏览器中选择原账号「{name}」完成授权。',
    pendingHintClosed: '未能打开授权页，请点「在浏览器打开」重试。',
    loginFailed: '登录未完成。请确认 WorkBuddy 官方授权可用后重试。',
    loginRetrying: '暂时无法确认授权，正在重试…',
    loginMismatch: '授权账号与原账号不一致。请使用原账号重新登录。',
    loginExpired: '授权已超时，请重新登录。',
    loginEnded: '本次授权已结束，请查看账号状态。',
    loginDone: '已登录 {name}',
    loginCancel: '取消登录',
    loginCancelling: '正在取消…',
    loginCancelFailed: '未能取消登录，请重试。',
    openBrowser: '在浏览器打开',
    cancel: '取消',
    noAccountsTitle: '登录后开始使用',
    refreshAccount: '刷新',
    relogin: '重新登录',
    remove: '移除',
    confirmRemove: '确认移除',
    removeWarning: '要从插件中移除「{name}」吗？',
    removing: '移除中…',
    credits: '积分',
    creditsUpdated: '上次更新 {time}',
    streak: '连登 {n} 天',
    checkedToday: '今日已签到',
    notCheckedToday: '今日签到待确认',
    noActivity: '当前没有签到活动',
    checkinIneligible: '今日不可签到',
    checkinFailed: '今日签到失败',
    loginRequired: '待登录',
    awaitingRenewal: '等待续期',
    authPaused: '授权暂时受限',
    expired: '已过期',
    routingOnBtn: '已启用',
    routingOffBtn: '手动停用',
    routingToggleAria: '切换 {name} 的模型路由',
    routingOnTitle: '停用此账号的模型请求，保留适用的自动任务',
    routingOffTitle: '恢复此账号的模型请求',
    modelLimitUpstreamTag: '上游限额', modelLimitUpstreamTagTitle: '上游已提示该模型额度用满；本地统计未到时按满值显示', modelLimitUpstreamFullNote: '上游提示已用满', modelLimitUpstreamNote: '上游额度用满', modelLimitCalls: '{n} 次调用',
    modelLimitsLabel: '有限额模型', modelLimitEstimated: '估算', modelLimitEstimatedTitle: '额度按本机使用记录与实测上限估算，不是上游给出的数值', modelLimitQuotaDaily: '日额度 {quota}', modelLimitQuotaWindow: '{hours} 小时额度 {quota}', modelLimitUsed: '已用 {used}', modelLimitResetAt: '{time} 重置', modelLimitUpstreamReset: '上游重置 {time}', modelLimitUpstreamFull: '上游额度用满', modelLimitReservePaused: '已暂停路由（保留 5%）',
    enterprise: '企业',
    tokenValidUntil: '登录有效至 {time}',
    privacyNote: '登录信息仅保存在本机。',
    jobTitle: '最近一次执行',
    jobRunning: '进行中',
    jobDone: '完成',
    jobPartial: '部分成功',
    jobFailed: '失败',
    jobInterrupted: '已中断',
    jobEmpty: '还没有执行记录。',
    scheduleTitle: '定时',
    scheduleNext: '下次 {day} {clock}（北京时间）',
    scheduleToday: '今天',
    scheduleTomorrow: '明天',
    providerTitle: '模型供应商', modelSettings: '模型设置',
    providerHint: '模型目录由 WorkBuddy 自动同步，实际可用范围取决于账号权限。',
    providerRegistered: '已同步',
    providerWaiting: '目录待同步',
    providerNotRegistered: '未注入',
    relayOriginNeeded: 'Kettu 要求本机回环地址由你亲手保存一次。打开本插件页的「设置」，地址已填好，点一次「保存」就会自动注入（之后升级不再询问）。',
    providerPlaceholderLogin: '未登录',
    providerPlaceholderNone: '未选择模型',
    providerPlaceholderError: '目录读取失败',
    providerCatalogStale: '缓存目录',
    providerPortBusy: '端口被占用',
    providerOff: '未启用',
    providerFailed: '注入失败',
    models: '已选模型',
    catalogAt: '目录读取',
    catalogNext: '下次自动刷新',
    catalogTtlNote: '每 60 分钟自动重新读取',
    retryCatalog: '重试',
    endpoint: '接口地址',
    syncCatalog: '同步模型目录',
    providerModelsNote: '模型目录每小时更新一次。刷新失败时会保留上次读取的列表并提示。',
    providerNonChatTitle: '图片 / 视频 / 语音 / 嵌入模型',
    providerNonChatHint: '图片和视频模型来自账号目录，语音和嵌入来自独立服务。使用前请确认当前账号有相应权限。',
    providerMediaImage: '图片 / 改图',
    providerMediaVideo: '视频',
    providerServices: '语音 / 嵌入服务',
    providerMediaNone: '当前目录未列出图片或视频模型。',
    providerMediaOff: '媒体模型清单开关已关闭；端点仍可使用，但 /v1/models 只列出聊天模型。',
    providerMediaToggle: '在模型列表中显示媒体、语音和嵌入服务',
    providerMediaToggleDesc: '关闭后 /v1/models 仅列出聊天模型，媒体服务仍可单独查询。',
    providerMediaInList: '包含在 /v1/models 与「获取模型」结果中',
    providerMediaNotListed: '未包含在 /v1/models（媒体模型开关已关闭）',
    providerFetchModelsHint: 'Kettu 的「获取模型 / 测试连接」会读取此版本的模型列表。',
    providerEfforts: '推理档位',
    providerImages: '支持图片输入',
    providerEffortsNone: '未声明推理档位',
    providerCustom: '企业自有',
    providerKeyOnly: '此版本仅有已保存的密钥账号。',
    providerMediaModels: '媒体模型',
    providerSearchPh: '查找非聊天模型…',
    providerSearchClear: '清除查找',
    providerTaskWaitTitle: '视频任务',
    modelCatalogEmpty: '此版本尚未同步模型目录。',
    modelCatalogErrorHint: '本次未能读取模型目录，请稍后刷新。',
    modelCatalogStaleHint: '缓存目录仅供参考，当前账号可用的模型尚未确认。',
    modelPickTitle: '选择要让 Kettu 看到的模型',
    modelPickHint: '可搜索和查找账号目录中的模型。点击模型即可切换勾选，Kettu 供应商只列出已勾选的聊天模型。',
    modelSearchPh: '搜索模型名称或 ID…',
    modelSearchClear: '清除搜索',
    modelFilterAll: '全部',
    modelFilterSelected: '仅所选',
    modelFilterNewest: '每系最新',
    modelFilterFree: '仅免费',
    modelAll: '全选',
    modelNone: '全不选',
    modelEmpty: '没有匹配的模型',
    modelClearFilters: '清除查找',
    modelCount: '已选 {n} / {total}',
    modelCountNone: '未选择模型',
    modelNonePicked: '未选模型（Kettu 只看到占位模型）',
    modelTagNew: '新',
    modelTagPromo: '限时',
    modelFree: '免费',
    modelTakesImages: '图片输入', modelTools: '工具调用', modelReasoning: '推理',
    modelEfforts: '推理 {n} 档',
    modelCustom: '企业',
    context: '上下文',
    modelSaved: '模型选择已保存',
    modelSelectNone: '未选择任何模型（Kettu 将只看到占位模型）',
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
    needConfirmTitle: '本机转发端口被占用',
    needConfirmBody: '本机转发端口 {origin} 被其他程序占用，模型供应商暂时无法注入。关闭占用该端口的程序后会自动重试，无需修改插件设置。',
    relayRunning: '本机转发已启动：{origin}',
    relayStopped: '本机转发尚未启动',
    failReason: '原因：{reason}',
    tabSettings: '设置',
    settingsTitle: '设置',
    secGeneral: '通知与模型',
    setAutoCheckin: '每日自动签到',
    setAutoCheckinDesc: '北京时间，最多两个时点，用逗号分隔。国内个人账号还会定时检查奖励。旅行、开盒、抽奖和连签兑换仅在已确认资格和费用时执行。',
    setCheckinTime: '签到时间',
    setCheckinTimePh: 'HH:MM，例如 09:05',
    setNotify: '系统通知',
    setNotifyDesc: '签到、刷新完成或账号授权失效时发送通知。',
    secAccess: '局域网访问',
    accessEnable: '允许局域网设备检查运行状态',
    accessEnableDesc: '默认关闭。开启后仅在所选局域网 IPv4 地址提供 /health。模型、目录和媒体仅限本机。',
    accessKeySavedToast: '已更新局域网访问设置',
    balanceReserveBadge: '预留 20 积分 · 已暂停路由',
    balanceReserveHint: '余额低于 20 积分，后续请求不再路由到这个账号；充值或余额回到 20 以上后自动恢复。',
    accessHostSavedToast: '已保存本机局域网 IP',
    accessHostLabel: '本机局域网 IP',
    accessHostPh: '例如 192.168.1.10（留空 = 清除）',
    accessHostSave: '保存 IP',
    accessHostInvalid: '本机局域网 IP 需为局域网 IPv4 地址，例如 192.168.1.10、10.0.0.5 或 172.16.0.8（不含端口和路径）',
    accessHostSaved: '已保存本机局域网 IP',
    accessPathNote: '请妥善保管含随机路径的地址。仅在可信网络内使用局域网访问。',
    accessAuthNote: '本机 /workbuddy 接口需通过 Authorization 或 X-API-Key 请求头发送访问密钥。',
    accessDetect: '重新探测',
    accessDetected: '自动读取',
    accessManual: '手动覆盖',
    accessNativeLabel: '原生伴随程序',
    accessNativeOn: '运行中（版本 {v}）',
    accessNativeOff: '未连接，可手动填写局域网 IP',
    accessNativeHost: '主机 {h}',
    accessLanIpsLabel: '本机局域网 IPv4（点击切换）',
    accessFixedBase: '局域网健康检查地址',
    accessFixedOff: '开启局域网访问且伴随程序运行后可用。',
    accessFixedError: '固定地址代理出错：{e}',
    accessHostHint: '原生伴随程序会自动读取这台电脑的局域网 IPv4（可点「重新探测」刷新、点上方列表切换网卡）；这里填写会覆盖自动结果（留空 = 恢复自动）。',
    accessKeyLabel: '访问密钥（可修改）',
    accessKeyDesc: '本机客户端可用 Authorization: Bearer <密钥>。修改或重新生成后，旧密钥立即失效，地址保持不变。',
    accessKeyPh: '至少 8 位，字母 / 数字 / . _ -',
    accessKeySave: '保存密钥',
    accessKeyRegenerate: '重新生成',
    accessKeySaved: '已保存访问密钥，旧密钥已失效',
    accessKeyInvalid: '密钥需为 8–64 位，只能包含字母、数字和 . _ -',
    accessKeyShow: '显示密钥与地址',
    accessKeyHide: '隐藏密钥与地址',
    accessKeyCopy: '复制密钥',
    accessKeyHint: '完整密钥只需在本页查看与复制；在 Kettu 设置 → 模型供应商等客户端里填写下面任一 Base URL，并带上 Authorization 请求头。',
    accessPortLabel: '端口',
    accessPortDesc: '聊天与图片 / 视频 / 语音 / 嵌入共用同一个本机监听端口，在 Kettu 插件页「接收请求」里能看到同一个地址。',
    accessLoopbackBase: '本机 OpenAI 兼容地址（Base URL）',
    accessAuthHeader: '认证请求头',
    accessCopy: '复制',
    accessCopied: '已复制到剪贴板',
    accessEndpoint: '接口',
    accessEndpointPath: '路径 / 地址',
    accessEndpointMethod: '方法',
    accessEndpointsTitle: '全部接口（媒体与聊天同一端口）',
    accessMcpNote: 'MCP 端点给智能体用（插件已自动注册到 Kettu）；外部访问同样需要 Bearer 密钥。',
    accessNotRunning: '本机转发监听尚未启动，地址会在启动后显示。',
    accessKeyMissing: '还没有生成密钥，点击「重新生成」创建。',
    setRegisterProviders: '在 Kettu 中提供 WorkBuddy 模型',
    setRegisterProvidersDesc: '关闭后，Kettu 将不再列出这些模型。已保存的选择会保留。',
    saveSettings: '保存设置',
    resetDefaults: '恢复默认',
    settingsSaved: '设置已保存',
    timeInvalid: '时间格式应为 HH:MM，最多两个，用逗号分隔，例如 09:15,21:15',
    logTitle: '运行记录',
    logEmpty: '还没有记录。',
    clearLog: '清空记录',
    logUnknownAccount: '系统',
    close: '关闭',
    requestFailed: '请求失败',
  },
  en: {
    liveModel: 'Model', liveStatus: 'Status', liveTime: 'Time', liveElapsed: 'Duration', liveResult: 'Result', liveUsage: '↑In ↓Out',
    refresh: 'Refresh',
    tabAccounts: 'Accounts', tabUsage: 'Usage',
    tabLive: 'Live', liveAll: 'All', liveDone: 'Succeeded', liveFailed: 'Failed', liveRunning: 'Running', liveLimited: 'Rate limited', liveClear: 'Clear records', liveEmpty: 'No requests yet', liveRecent: 'Latest', liveTotal: 'Recent requests', liveCredits: 'Credits', liveNoCredits: 'Credits not returned', liveDelta: 'Balance estimate', liveUpstream: 'From upstream', liveDetails: 'Request details', livePrepare: 'Preparing', liveRoute: 'Routing', liveOpen: 'Opening upstream', liveResponse: 'Responding', liveComplete: 'Completed', liveHeaders: 'Waiting for headers', liveInterrupted: 'Interrupted', liveTokens: 'Input / output / total tokens', liveSummary: 'Messages / tools / max tokens', liveEnded: 'Ended at', liveExpired: 'Authorization failed', liveChina: 'China', liveIntl: 'International', livePending: 'Awaiting route',
    nonChatChina: 'WorkBuddy China', nonChatIntl: 'WorkBuddy AI International',
    liveRouteTitle: 'Request route', liveRouteClient: 'KETTU / Client', liveRouteModel: 'Model', liveRouteSite: 'Version', liveRouteAccount: 'Account', liveRouteResult: 'Result', liveRoutePick: 'Select a request to inspect its route, timing and context', liveRouteResolved: 'Resolved to {model}',
    liveLimitLabel: 'Rows to keep', liveLimitHint: 'How many recent request records the Live tab keeps ({min}–{max}), default 200. Takes effect and saves immediately.', liveLimitApply: 'Apply', liveLimitRange: 'Enter an integer between {min} and {max}', liveLimitSaved: 'Live records now keep the latest {n}', liveLimitUnit: 'rows',
    usageTabTitle: 'Usage today', usageTabHint: "Today's used credits by Beijing calendar day for every account and every model (chat plus image, edit, video, speech synthesis and transcription, embeddings), with call counts and tokens. Credits come from the upstream reply or a balance-difference estimate; calls without credit data count as calls only — never an invented number.", usageAccountsTitle: 'By account', usageModelsTitle: 'By model', usageKindsTitle: 'By kind', usageSourceTitle: 'Source',
    usageTotalCredits: 'Credits today', usageTotalCalls: 'Calls', usageTotalTokens: 'Tokens', usageMediaCredits: 'Non-chat credits', usageMediaCalls: 'Non-chat calls', usageEstimated: 'incl. est. {n}', usageNoData: 'No usage yet today', usageNoDataDesc: 'Send a request to a WorkBuddy chat model or to an image / video / speech / embedding model and usage appears here per account and model.', usageNoCredits: 'No credit returned', usageCallsUnit: '{n} calls', usageTokensUnit: '{n} tok', usageCreditsUnit: '{n} credits', usageEstTag: 'est', usageSourceHttp: 'Local HTTP', usageSourceMcp: 'MCP', usageHistoryTitle: 'Last {n} days', usageModelMedia: 'Non-chat', usageKindChat: 'Chat', usageKindImage: 'Image', usageKindVideo: 'Video', usageKindTts: 'Text to speech', usageKindAsr: 'Speech to text', usageKindEmbedding: 'Embedding', usageKindMessages: 'Messages', usageKindResponses: 'Responses', usageCreditHintModel: 'credits + calls + tokens', usageCreditHintAccount: 'credits + calls',

    liveKpiTotal: 'Requests', liveKpiSuccess: 'Succeeded', liveKpiFailed: 'Failed', liveKpiRunning: 'Running', liveKpiRate: 'Success rate', liveKpiAvg: 'Avg duration', liveKpiCredits: 'Total credits',
    liveHourTitle: 'Requests in the last 24 h', liveHourTip: '{h}:00 · {ok} ok · {fail} failed', liveModelMix: 'Model mix', liveModelCalls: '{n} calls', liveModelOther: '{n} more', liveModelEmpty: 'No model requests to chart yet', liveChartRows: 'last {n} rows', statSparkTip: '{h}:00 · {n} calls',
    liveTimingTitle: 'Where the time went', liveTimingDetail: 'Stage breakdown', liveTimingPrepare: 'Prepare / route', liveTimingOpen: 'Upstream connect', liveTimingFirstByte: 'First byte', liveTimingStream: 'Streaming', liveTimingTotal: 'Completed (total)', liveTimingMissing: 'No stage timings for this record (older version)', liveTimingFailed: 'failed', liveTimingWaiting: 'in progress',
    liveContextTitle: 'Context window', liveCtxSystem: 'System prompt', liveCtxTools: 'Tool definitions', liveCtxToolResults: 'Tool results', liveCtxConversation: 'Conversation', liveCtxEstimated: 'Estimated', liveCtxEmpty: 'No context statistics', liveCtxTotal: 'Estimated total', liveCtxUpstream: 'Upstream prompt_tokens', liveCtxMeta: '{messages} messages · {tools} tools', liveCtxPrivacy: 'Only estimated token counts per category are stored; message text is never saved.',
    tabTasks: 'Tasks',
    tasksTitle: 'Task center',
    tasksRefresh: 'Refresh tasks',
    tasksEmpty: 'No tasks today',
    tasksDone: 'Completed',
    tasksHideNote: 'Progress comes from WorkBuddy. Finish any personal steps in the official app, then refresh.',
    tasksReward: 'Reward {credit} credits',
    tasksProgress: 'Progress {current}/{target}',
    tasksBusy: 'Working…',
    tasksUpdated: 'Updated {time}',
    pinComposer: 'Pin under composer',
    pinComposerHint: 'When off, the WorkBuddy credits row is hidden under the composer',
    keyBadge: 'API key',
    keyNoCredits: 'Credits unknown (API key account)',
    tabProvider: 'Models',
    tabRouting: 'Routing',
    tabLog: 'Log',
    headlineNone: 'Not signed in to WorkBuddy',
    headline: '{alive}/{total} accounts in routing',
    headlineBusy: 'Running…',
    statAccounts: 'Accounts',
    statAlive: 'Model routing',
    statRoutingSub: 'Manually off {n}',
    statChecked: 'Checked in today',
    statCredits: 'Total credits',
    statUsedToday: 'Credits used today', statUsedTodayEst: 'incl. est. {n}', statUsedTodayCount: '{n} req',
    bootLoading: 'Loading…',
    login: 'Sign in to WorkBuddy',
    loginSite: 'WorkBuddy edition',
    loginIntro: 'Sign in once in your browser for both WorkBuddy models and tasks. Features depend on account permissions.',
    addAccount: 'Add an account',
    addAccountHint: 'To use another WorkBuddy account, authorize it in your browser.',
    signedIn: 'Signed in',
    routeManualTitle: 'Manual account', routeManualPick: 'Select an account', routeOrder: 'Order', routeWeight: 'Weight',
    routeManualNote: 'Choose an enabled account. Editions without a selection cannot handle model requests.',
    routingHint: 'Account switches apply immediately to model requests. Accounts stay fixed once output begins.',
    refreshSite: 'Refresh catalogue', refreshSiteBusy: 'Refreshing…', injectedLabel: '{name} injected', notInjectedLabel: '{name} not injected',
    checkinJob: 'Check-in',
    refreshAll: 'Refresh balances',
    accountSection: 'Accounts',
    loginStarting: 'Opening WorkBuddy…',
    pendingSection: 'Waiting for approval',
    pendingHint: 'Finish signing in to WorkBuddy in your browser. Your account will update automatically.',
    pendingAccount: 'Sign in with the original account “{name}” in your browser.',
    pendingHintClosed: 'The page did not open. Choose “Open in browser” to try again.',
    loginFailed: 'Sign-in failed. Check that WorkBuddy sign-in is available and try again.',
    loginRetrying: 'Unable to confirm approval yet. Retrying…',
    loginMismatch: 'The account did not match. Sign in with the original account.',
    loginExpired: 'Sign-in timed out. Please try again.',
    loginEnded: 'This sign-in has ended. Check your account status.',
    loginDone: 'Signed in as {name}',
    loginCancel: 'Cancel sign-in',
    loginCancelling: 'Cancelling…',
    loginCancelFailed: 'Could not cancel sign-in. Please try again.',
    openBrowser: 'Open in browser',
    cancel: 'Cancel',
    noAccountsTitle: 'Sign in to get started',
    refreshAccount: 'Refresh',
    relogin: 'Sign in again',
    remove: 'Remove',
    confirmRemove: 'Confirm removal',
    removeWarning: 'Remove “{name}” from the plugin?',
    removing: 'Removing…',
    credits: 'Credits',
    creditsUpdated: 'Updated {time}',
    streak: '{n} day streak',
    checkedToday: 'Checked in today',
    notCheckedToday: 'No check-in confirmed today',
    noActivity: 'No check-in activity',
    checkinIneligible: 'Not eligible today',
    checkinFailed: 'Check-in failed today',
    loginRequired: 'Sign-in required',
    awaitingRenewal: 'Awaiting renewal',
    authPaused: 'Authorization paused',
    expired: 'Expired',
    routingOnBtn: 'Enabled',
    routingOffBtn: 'Manually off',
    routingToggleAria: 'Toggle model routing for {name}',
    routingOnTitle: 'Stop model requests for this account and keep eligible tasks running',
    routingOffTitle: 'Resume model requests for this account',
    modelLimitUpstreamTag: 'upstream limit', modelLimitUpstreamTagTitle: 'Upstream reported this model\'s quota reached; shown full even before the local count gets there', modelLimitUpstreamFullNote: 'upstream reported full', modelLimitUpstreamNote: 'upstream full', modelLimitCalls: '{n} calls',
    modelLimitsLabel: 'Limited models', modelLimitEstimated: 'est.', modelLimitEstimatedTitle: 'Quota is estimated from local usage against a measured cap, not a value reported upstream', modelLimitQuotaDaily: 'Daily quota {quota}', modelLimitQuotaWindow: '{hours}h quota {quota}', modelLimitUsed: 'used {used}', modelLimitResetAt: 'resets {time}', modelLimitUpstreamReset: 'upstream reset {time}', modelLimitUpstreamFull: 'upstream quota reached', modelLimitReservePaused: 'routing paused (5% kept)',
    enterprise: 'Enterprise',
    tokenValidUntil: 'Sign-in valid until {time}',
    privacyNote: 'Sign-in details stay on this device.',
    jobTitle: 'Last run',
    jobRunning: 'Running',
    jobDone: 'Done',
    jobPartial: 'Partly done',
    jobFailed: 'Failed',
    jobInterrupted: 'Interrupted',
    jobEmpty: 'No run yet.',
    scheduleTitle: 'Schedule',
    scheduleNext: 'Next {day} {clock} (Beijing time)',
    scheduleToday: 'today',
    scheduleTomorrow: 'tomorrow',
    providerTitle: 'Model providers', modelSettings: 'Model settings',
    providerHint: 'The WorkBuddy catalogue syncs automatically. Model access depends on account permissions.',
    providerRegistered: 'Synced',
    providerWaiting: 'Awaiting sync',
    providerNotRegistered: 'Not injected',
    relayOriginNeeded: 'Kettu lets a plugin provider reach a loopback address only after you save it once. Open this plugin\'s page, Settings, press Save with the filled address, and the models are injected; later upgrades keep it.',
    providerPlaceholderLogin: 'Not signed in',
    providerPlaceholderNone: 'No models selected',
    providerPlaceholderError: 'Catalogue unavailable',
    providerCatalogStale: 'Cached catalogue',
    providerPortBusy: 'Port busy',
    providerOff: 'Off',
    providerFailed: 'Injection failed',
    models: 'Selected models',
    catalogAt: 'Catalogue read',
    catalogNext: 'Next automatic refresh',
    catalogTtlNote: 'Re-read every 60 minutes',
    retryCatalog: 'Retry',
    endpoint: 'Endpoint',
    syncCatalog: 'Sync catalogue',
    providerModelsNote: 'The catalogue refreshes hourly. If a refresh fails, the previous list stays visible with a warning.',
    providerNonChatTitle: 'Image / video / speech / embedding models',
    providerNonChatHint: 'Image and video models come from your catalogue. Speech and embeddings use separate services. Check that your account has access.',
    providerMediaImage: 'Image / edit',
    providerMediaVideo: 'Video',
    providerServices: 'Speech / embedding services',
    providerMediaNone: 'This catalogue lists no image or video models.',
    providerMediaOff: 'The media model listing switch is off; endpoints still work, but /v1/models lists chat models only.',
    providerMediaToggle: 'List media, speech and embedding services',
    providerMediaToggleDesc: 'When off, /v1/models lists chat models only. Media services can still be queried separately.',
    providerMediaInList: 'Listed by /v1/models and "fetch models"',
    providerMediaNotListed: 'Not listed by /v1/models (media listing switch is off)',
    providerFetchModelsHint: 'Kettu reads this model list when you use “fetch models / test connection”.',
    providerEfforts: 'Reasoning levels',
    providerImages: 'Takes images',
    providerEffortsNone: 'No reasoning levels declared',
    providerCustom: 'Enterprise',
    providerKeyOnly: 'Only saved key accounts exist for this edition.',
    providerMediaModels: 'Media models',
    providerSearchPh: 'Find a non-chat model…',
    providerSearchClear: 'Clear search',
    providerTaskWaitTitle: 'Video tasks',
    modelCatalogEmpty: 'The catalogue for this edition has not synced yet.',
    modelCatalogErrorHint: 'Unable to read the catalogue. Try refreshing later.',
    modelCatalogStaleHint: 'This cached catalogue is for reference. Current model access is unconfirmed.',
    modelPickTitle: 'Choose the models Kettu should see',
    modelPickHint: 'Search or filter your catalogue. Kettu lists only the selected chat models. Click a model to toggle it.',
    modelSearchPh: 'Search model name or ID…',
    modelSearchClear: 'Clear search',
    modelFilterAll: 'All',
    modelFilterSelected: 'Selected',
    modelFilterNewest: 'Latest per vendor',
    modelFilterFree: 'Free only',
    modelAll: 'Select all',
    modelNone: 'Select none',
    modelEmpty: 'No matching models',
    modelClearFilters: 'Clear filters',
    modelCount: '{n} / {total} selected',
    modelCountNone: 'No model selected',
    modelNonePicked: 'No model selected (Kettu only sees a placeholder model)',
    modelTagNew: 'New',
    modelTagPromo: 'Limited',
    modelFree: 'Free',
    modelTakesImages: 'Image input', modelTools: 'Tool calls', modelReasoning: 'Reasoning',
    modelEfforts: 'Reasoning {n} levels',
    modelCustom: 'Enterprise',
    context: 'Context',
    modelSaved: 'Model selection saved',
    modelSelectNone: 'No model selected (Kettu only sees a placeholder model)',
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
    needConfirmTitle: 'Local relay port is busy',
    needConfirmBody: 'The local relay port {origin} is used by another program, so the model providers cannot be injected yet. Close that program and the plugin retries automatically — no plugin setting needs editing.',
    relayRunning: 'Loopback relay is running at {origin}',
    relayStopped: 'Loopback relay is not running',
    failReason: 'Reason: {reason}',
    tabSettings: 'Settings',
    settingsTitle: 'Settings',
    secGeneral: 'Notifications and models',
    setAutoCheckin: 'Daily check-in',
    setAutoCheckinDesc: 'Enter up to two Beijing times separated by a comma. China personal accounts also check rewards periodically. Travel, boxes, draws and streak redemptions require confirmed eligibility and costs.',
    setCheckinTime: 'Check-in time',
    setCheckinTimePh: 'HH:MM, such as 09:05',
    setNotify: 'System notifications',
    setNotifyDesc: 'Notify when check-in or refresh finishes or authorization expires.',
    secAccess: 'LAN access',
    accessEnable: 'Allow health checks on the local network',
    accessEnableDesc: 'Off by default. Enabling this exposes only /health on the selected LAN IPv4 address. Models, catalogues and media stay local.',
    accessKeySavedToast: 'LAN access settings updated',
    balanceReserveBadge: 'Reserved 20 credits · routing paused',
    balanceReserveHint: 'Balance is below 20 credits, so later requests are no longer routed here; it resumes automatically once the balance is 20 or more.',
    accessHostSavedToast: 'LAN IP saved',
    accessHostHint: 'The native companion detects this computer\'s LAN IPv4 automatically (click "Detect again" to refresh, or click an adapter above); typing here overrides the detected address (empty restores auto-detection).',
    accessDetect: 'Detect again',
    accessDetected: 'Detected automatically',
    accessManual: 'Manual override',
    accessNativeLabel: 'Native companion',
    accessNativeOn: 'Running (version {v})',
    accessNativeOff: 'Disconnected. You can enter a LAN IP manually.',
    accessNativeHost: 'Host {h}',
    accessLanIpsLabel: 'This computer\'s LAN IPv4 (click to switch)',
    accessFixedBase: 'LAN health check',
    accessFixedOff: 'Available when LAN access is on and the companion is running.',
    accessFixedError: 'Fixed-address proxy error: {e}',
    accessHostLabel: 'This computer\'s LAN IP',
    accessHostPh: 'e.g. 192.168.1.10 (empty clears)',
    accessHostSave: 'Save IP',
    accessHostInvalid: 'The LAN IP must be a private IPv4 address such as 192.168.1.10, 10.0.0.5 or 172.16.0.8 (no port or path)',
    accessHostSaved: 'LAN IP saved',
    accessPathNote: 'Keep addresses with a random path private. Use LAN access on trusted networks only.',
    accessAuthNote: 'Local /workbuddy endpoints require the access key in the Authorization or X-API-Key header.',
    accessKeyLabel: 'Access key (editable)',
    accessKeyDesc: 'Local clients call with Authorization: Bearer <key>. The key is stored in the plugin\'s own settings; changing or regenerating it invalidates the old key at once (401) while the addresses stay the same.',
    accessKeyPh: 'At least 8 chars: letters, digits, . _ -',
    accessKeySave: 'Save key',
    accessKeyRegenerate: 'Regenerate',
    accessKeySaved: 'Access key saved; the old key no longer works',
    accessKeyInvalid: 'The key must be 8–64 characters of letters, digits and . _ -',
    accessKeyShow: 'Show key and addresses',
    accessKeyHide: 'Hide key and addresses',
    accessKeyCopy: 'Copy key',
    accessKeyHint: 'The full key is only shown and copied here; in Kettu Settings → Model providers and other clients, enter one of the base URLs below with the Authorization header.',
    accessPortLabel: 'Port',
    accessPortDesc: 'Chat and image / video / speech / embedding share the same local listener port; the plugin page ("Receives requests") shows the same address.',
    accessLoopbackBase: 'Loopback OpenAI-compatible base URL',
    accessAuthHeader: 'Auth header',
    accessCopy: 'Copy',
    accessCopied: 'Copied to the clipboard',
    accessEndpoint: 'Endpoint',
    accessEndpointPath: 'Path / URL',
    accessEndpointMethod: 'Method',
    accessEndpointsTitle: 'All endpoints (media and chat share one port)',
    accessMcpNote: 'The MCP endpoint is for agents (already registered in Kettu automatically); external access still needs the Bearer key.',
    accessNotRunning: 'The local relay listener is not running yet; addresses appear once it starts.',
    accessKeyMissing: 'No key yet — click "Regenerate" to create one.',
    setRegisterProviders: 'Show WorkBuddy models in Kettu',
    setRegisterProvidersDesc: 'Turning this off removes the models from Kettu. Your selections are saved.',
    saveSettings: 'Save settings',
    resetDefaults: 'Restore defaults',
    settingsSaved: 'Settings saved',
    timeInvalid: 'Up to two times in HH:MM, comma separated, such as 09:15,21:15',
    logTitle: 'Run log',
    logEmpty: 'Nothing logged yet.',
    clearLog: 'Clear log',
    logUnknownAccount: 'System',
    close: 'Close',
    requestFailed: 'Request failed',
  },
}

const ICONS = {
  route: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10M18 7v1a4 4 0 0 1-4 4H6"/>',
  filter: '<path d="M3 5h18l-7 8v5l-4 2v-7z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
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
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.4 2.6 2.6L16 9.5"/>',
  alert: '<path d="M12 4 3 20h18z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
}

// ---- visibility / burst gate -------------------------------------------------
// Shared by every panel refresh trigger (live polling, login polling, message-driven
// renders): hidden pages never post or touch the DOM, bursts coalesce into one
// update, in-flight replies clear the gate instead of locking it, and becoming
// visible flushes the latest pending update with at most one refresh request.

function createPanelGate(env) {
  const BURST_MS = 80
  const MIN_POLL_GAP_MS = 400
  const LIVE_TIMEOUT_MS = 5000
  let burstTimer = null
  let pendingApply = null
  let liveInFlight = false
  let liveTimer = null
  let pendingRefresh = false
  let lastPollAt = 0
  function isHidden() { return env.isHidden() === true }
  function cancelBurst() {
    if (burstTimer !== null) { env.cancel(burstTimer); burstTimer = null }
  }
  function clearLive() {
    liveInFlight = false
    if (liveTimer !== null) { env.cancel(liveTimer); liveTimer = null }
  }
  const gate = {
    isHidden: isHidden,
    // Coalesce pushes while visible; while hidden keep only the latest apply and no timer.
    push: function (apply, ms) {
      pendingApply = apply
      if (isHidden()) { cancelBurst(); return false }
      if (burstTimer !== null) return true
      burstTimer = env.schedule(function () {
        burstTimer = null
        const fn = pendingApply
        pendingApply = null
        if (fn && !isHidden()) fn()
      }, ms === undefined ? BURST_MS : ms)
      return true
    },
    requestLivePoll: function () {
      if (isHidden()) { pendingRefresh = true; return false }
      if (liveInFlight || (lastPollAt > 0 && env.now() - lastPollAt < MIN_POLL_GAP_MS)) {
        pendingRefresh = true
        return false
      }
      pendingRefresh = false
      liveInFlight = true
      lastPollAt = env.now()
      if (liveTimer !== null) env.cancel(liveTimer)
      liveTimer = env.schedule(function () { liveTimer = null; liveInFlight = false }, LIVE_TIMEOUT_MS)
      env.post({ type: 'live.poll' })
      return true
    },
    liveReceived: function () {
      clearLive()
      pendingRefresh = false
    },
    markRefresh: function () { pendingRefresh = true },
    onHidden: function () {
      cancelBurst()
      clearLive()
    },
    onVisible: function () {
      cancelBurst()
      const fn = pendingApply
      pendingApply = null
      if (fn && !isHidden()) fn()
      const need = pendingRefresh || (typeof env.tab === 'function' && env.tab() === 'live')
      pendingRefresh = false
      clearLive()
      lastPollAt = 0
      if (need) gate.requestLivePoll()
    },
    stats: function () { return { queued: burstTimer !== null, liveInFlight: liveInFlight, pendingRefresh: pendingRefresh } },
  }
  return gate
}

/**
 * @typedef {Record<string, [string, string]>} TaskLabels
 * @typedef {{id:string, name:string, isKey?:boolean, enterprise?:boolean, disabled?:boolean, authPaused?:boolean,
 *   routingAutoDisabled?:boolean, checkinPending?:boolean, checkin?:{day:string, outcome:string}}} TaskAccount
 * @typedef {{action:string, state:string, reason?:string, accepted?:number, claimed?:number,
 *   prize?:string, address?:boolean, credit?:number}} TaskStep
 * @typedef {{type:string, action:string, requestId:number|null, accountIds:string[], accountId?:string,
 *   done:number, total:number, success:number, failed:number, busy?:boolean, error?:boolean,
 *   reports:Array<{accountId:string, results:TaskStep[]}>}} TaskBatch
 * @typedef {{type:string, action?:string, name?:string, state?:string, cost?:number, days?:number,
 *   voucherCost?:number, pending?:boolean, disabled?:boolean} & Record<string, unknown>} RewardItem
 * @typedef {{revision?:string, items?:RewardItem[], blocked?:boolean, stopped?:boolean, error?:string,
 *   pending?:Array<{action:string}>}} RewardSection
 * @typedef {{id:string, name:string, stale?:boolean, error?:string, sections?:Record<string,RewardSection>}} TaskRow
 */
const state = {
  snap: null,
  liveFilter: 'all',
  liveSelected: '',
  liveFollowing: true,
  tab: 'accounts',
  taskView: 'queue',
  taskQuery: '',
  taskSite: '',
  taskRequest: /** @type {{requestId:number, section:string, force:boolean} | null} */ (null),
  taskBatch: /** @type {TaskBatch | null} */ (null),
  taskPicker: '',
  taskConfirm: '',
  taskMembers: '',
  liveLimitDraft: '',
  liveLimitDirty: false,
  refreshingSite: '',
  loginSite: 'workbuddy',
  startingLogin: null,
  logins: new Map(),
  loginGeneration: 0,
  loginSnapshotAt: 0,
  loginRequests: new Map(),
  closedLogins: new Set(),
  loginNotice: '',
  backup: null,
  removing: '',
  refreshing: new Set(),
  togglingRouting: new Map(),
  clearingLog: false,
  logWindow: 'today',
  logFilter: '',
  logRead: new Map(),
  logHideRead: false,
  confirmRemove: '',
  filters: new Map(),
  filterField: '',
  filterQuery: '',
  tagEdits: new Map(),
  prefsDraft: null,
  settingsGroup: 'all',
  prefsDirtyKeys: new Set(),
  // LAN access (0.4.25): full key + addresses arrive in the `access` reply to `access.get`.
  access: null,
  accessKeyDraft: '',
  accessKeyDirty: false,
  accessShowKey: false,
  accessRequested: '',
  accessBusy: false,
  // 0.4.26: the computer's LAN IPv4 typed in the Settings block (saved to prefs.access.lanIp).
  accessLanIpDraft: '',
  accessLanIpDirty: false,
  routingDraft: null,
  routingDirty: false,
  routingError: '',
  routePreview: { model: '', site: '', keyId: '' },
  overviewReads: new Set(),
  overview: { tab: '', at: 0, id: 0 },
  draftRequests: {},
  draftSequence: 0,
  liveRevision: null,
  savingPrefs: false,
  savingModels: false,
  catalogSite: '',
  modelQuery: {},
  modelFilter: {},
  modelActions: {},
  themeDirty: false,
  dirty: { full: false, live: false, accounts: false, durations: false, usage: false, routing: false },
}

const panelGate = createPanelGate({
  isHidden: () => typeof document !== 'undefined' && document.hidden === true,
  post: (message) => kettu.postMessage(message),
  schedule: (fn, ms) => setTimeout(fn, ms),
  cancel: (id) => clearTimeout(id),
  now: () => Date.now(),
  tab: () => state.tab,
})

// Opening the Accounts tab (page load, tab switch, visible again) asks the script for one
// background refresh of account status; repeated opens inside a minute are coalesced.
const WB_ACCOUNTS_REFRESH_GAP_MS = 60 * 1000
let accountsAutoRefreshAt = 0
function requestAccountsAutoRefresh() {
  if (state.tab !== 'accounts') return false
  if (panelGate.isHidden()) return false
  const now = Date.now()
  if (accountsAutoRefreshAt && now - accountsAutoRefreshAt < WB_ACCOUNTS_REFRESH_GAP_MS) return false
  accountsAutoRefreshAt = now
  post({ type: 'accounts.autoRefresh' })
  return true
}

const lang = () => ((kettu.locale || 'zh-CN').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en')

// ---- theme mode --------------------------------------------------------------
// panel.css ships its own light / dark layer palette keyed on data-wb-theme. Kettu
// exposes the active mode on kettu.theme; data-theme and the host --bg-app token are
// fallbacks so the panel still picks the right layers in a plain preview.

function applyPanelTheme() {
  let mode = ''
  const theme = typeof kettu !== 'undefined' && kettu ? kettu.theme : null
  if (theme && (theme.mode === 'dark' || theme.mode === 'light')) mode = theme.mode
  if (!mode) {
    const attr = document.documentElement.getAttribute('data-theme')
    if (attr === 'dark' || attr === 'light') mode = attr
  }
  if (!mode) {
    try {
      const raw = String(getComputedStyle(document.documentElement).getPropertyValue('--bg-app') || '').trim().toLowerCase()
      const m = /^#([0-9a-f]{6})$/.exec(raw)
      if (m) {
        const n = parseInt(m[1], 16)
        const luma = (((n >> 16) & 255) * 0.2126 + ((n >> 8) & 255) * 0.7152 + (n & 255) * 0.0722) / 255
        mode = luma < 0.45 ? 'dark' : 'light'
      } else if (/^rgb\(/.test(raw)) {
        const parts = raw.replace(/[^0-9.,]/g, '').split(',')
        const luma = (Number(parts[0]) * 0.2126 + Number(parts[1]) * 0.7152 + Number(parts[2]) * 0.0722) / 255
        if (Number.isFinite(luma)) mode = luma < 0.45 ? 'dark' : 'light'
      }
    } catch (e) {}
  }
  if (!mode) mode = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  if (document.documentElement.getAttribute('data-wb-theme') !== mode) document.documentElement.setAttribute('data-wb-theme', mode)
}

function t(key, vars) {
  let text = (STR[lang()][key] !== undefined ? STR[lang()][key] : STR.zh[key] !== undefined ? STR.zh[key] : key)
  if (vars) for (const k of Object.keys(vars)) text = text.split('{' + k + '}').join(String(vars[k]))
  return text
}

// The host scrubs its snapshots. Suppress a whole unsafe line even in legacy logs or error replies.
function displayText(value) {
  const text = typeof value === 'string' ? value : ''
  const address = /(?:https?|file):|[?&](?:state|code|key)=|\/u\/[^\s/]+\//i
  const secret = /authorization\b|\bbearer\s|(?:token|cookie|password|passwd|secret|api[-_ ]?key|密钥|密码|令牌|授权码)["'\s]*[:=：]|\b(?:sk|ck|wb)[-_][\w-]{8,}|[\w+/=]{36,}|\{\s*"/i
  if (address.test(text) || secret.test(text)) {
    return localText('敏感内容已隐藏', 'Sensitive content hidden')
  }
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

function postDraft(message, stamp) {
  const id = ++state.draftSequence
  state.draftRequests[message.type] = { id: id, stamp: stamp }
  post(Object.assign({ requestId: id }, message))
}

function finishDraft(msg) {
  const pending = state.draftRequests[msg.saved]
  if (!pending || pending.id !== msg.requestId) return
  delete state.draftRequests[msg.saved]
  if (msg.saved === 'prefs.save') {
    for (const [key, value] of Object.entries(pending.stamp)) if (state.prefsDraft[key] === value) state.prefsDirtyKeys.delete(key)
    state.savingPrefs = false
  } else if (msg.saved === 'access.save') {
    state.accessBusy = false
    if (pending.stamp.field === 'key' && state.accessKeyDraft === pending.stamp.value) {
      state.accessKeyDirty = false
      state.accessKeyDraft = ''
    }
    if (pending.stamp.field === 'ip' && state.accessLanIpDraft === pending.stamp.value) {
      state.accessLanIpDirty = false
      state.accessLanIpDraft = ''
    }
  } else if (msg.saved === 'routing.save' && pending.stamp === JSON.stringify(state.routingDraft)) {
    state.routingDirty = false
    state.routingDraft = null
    if (!panelGate.isHidden()) showToast(localText('路由策略已保存', 'Routing saved'), 'ok')
  } else if (msg.saved === 'live.limit' && pending.stamp === state.liveLimitDraft) {
    state.liveLimitDirty = false
    state.liveLimitDraft = String(msg.liveLimit)
  }
}

function post(message) {
  kettu.postMessage(message)
}

// ---- derived data ----------------------------------------------------------

function accountCheckedToday(a) {
  return a.checkin?.day === bjToday() && ['claimed', 'done'].includes(a.checkin.outcome)
}

function checkinText(a) {
  const rec = a.checkin
  if (!rec || rec.day !== bjToday()) return t('notCheckedToday')
  if (rec.outcome === 'claimed') return t('checkedToday') + (rec.credit ? ' +' + rec.credit : '') + (rec.streak ? ' · ' + t('streak', { n: rec.streak }) : '')
  if (rec.outcome === 'done') return t('checkedToday') + (rec.credit ? ' +' + rec.credit : '')
  if (rec.outcome === 'inactive') return t('noActivity')
  if (rec.outcome === 'ineligible') return t('checkinIneligible')
  if (rec.outcome === 'failed' || rec.outcome === 'blocked') return t('checkinFailed')
  return t('notCheckedToday')
}

function editionName(a) {
  return t(a.intl || a.site === 'workbuddy-ai' ? 'liveIntl' : 'liveChina')
}

function needsLogin(a) {
  if (typeof a.needsLogin === 'boolean') return a.needsLogin
  return !!(a.expired || a.routingAutoDisabled)
}

// A renewable session can refresh even while its current access has expired.
function hasCurrentAccess(a) {
  return !a.disabled && !a.expired && !needsLogin(a)
}

function manuallyDisabled(a) {
  return !a.routingAutoDisabled && !accountRoutingEnabled(a)
}

function participatesInRouting(a) {
  if (typeof a.chatAvailable === 'boolean') return a.chatAvailable
  const routing = state.snap.settings?.routing
  return hasCurrentAccess(a) && a.chatAuthorized !== false && a.authState !== 'catalog-refused' && !a.authPaused && accountRoutingEnabled(a) && !accountBalanceReserved(a) &&
    !a.routingBlocks?.some(block => !block.model && !block.kind) &&
    (routing?.mode !== 'manual' || routing.manual?.[a.site] === a.id)
}

function personalAccount(a) {
  return !a.isKey && !a.enterprise && !a.disabled && !needsLogin(a)
}

function canRefresh(a) {
  return !a.isKey && !a.disabled && !needsLogin(a) && !a.authPaused
}

function tasksPaused(a) {
  return a.taskPauseUntil > Date.now() || (a.checkin?.day === bjToday() && (a.checkin.outcome === 'blocked' || a.checkin.authRefused))
}

function taskPauseText(a) {
  const until = beijingTime(a.taskPauseUntil)
  /** @type {TaskLabels} */
  const reasons = {
    auth: ['任务鉴权失败，可重新登录', 'Task authorization failed. Sign in again'],
    verification: ['需官方验证', 'Official verification required'], limited: ['上游限流', 'Rate limited'],
    restricted: ['活动或安全限制', 'Activity or security restriction'], cooldown: ['仍在冷却', 'Cooldown active'],
  }
  const cause = reasons[a.taskPauseKind]
  return [cause && localText(...cause), localText('任务已暂停', 'Tasks paused') +
    (until ? localText('至 ', ' until ') + until.slice(5, 16) + ' UTC+8' : '')].filter(Boolean).join(' · ')
}

/** @param {unknown} value */
function taskErrorText(value) {
  const text = displayText(value)
  if (lang() !== 'en' || !/[\u3400-\u9fff]/.test(text)) return text
  const status = text.match(/HTTP \d{3}/)?.[0]
  const hint = /限流/.test(text) ? 'Rate limited' : /鉴权/.test(text) ? 'Task authorization failed' :
    /暂停|受限/.test(text) ? 'Tasks paused' : /待核对|待确认/.test(text) ? 'Result pending verification' : 'Could not refresh task status'
  return [hint, status].filter(Boolean).join(' · ')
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

function jobHeadline(job) {
  if (!job) return ''
  return t(job.kind === 'checkin' ? 'checkinJob' : 'refreshAll')
}

// ---- render: header & tabs -------------------------------------------------

function renderHeader() {
  const snap = state.snap
  document.getElementById('version').textContent = snap ? 'v' + snap.version : 'v…'
  document.documentElement.lang = lang() === 'zh' ? 'zh-CN' : 'en'
  document.getElementById('title').textContent = 'WorkBuddy'
  const headline = document.getElementById('headline')
  if (!snap) headline.textContent = '…'
  else if (snap.busy) headline.textContent = t('headlineBusy')
  else if (!snap.accounts.length) headline.textContent = t('headlineNone')
  else headline.textContent = t('headline', { alive: snap.accounts.filter(participatesInRouting).length, total: snap.accounts.length })

  const refresh = document.getElementById('refresh-btn')
  refresh.title = t(state.snap?.accounts.some(canRefresh) ? 'refreshAll' : 'refresh')
  refresh.setAttribute('aria-label', refresh.title)
  refresh.disabled = !!snap?.busy
  refresh.replaceChildren(icon('refresh', 16))
  if (snap && snap.busy) refresh.classList.add('spinning')
  else refresh.classList.remove('spinning')
}

const PANEL_TABS = ['accounts', 'usage', 'tasks', 'provider', 'routing', 'settings', 'log', 'live']
  .filter(name => document.getElementById('tab-' + name))

function renderTabs() {
  const snap = state.snap
  const tabs = [
    ['accounts', 'user', 'tabAccounts', snap ? snap.accounts.length : 0],
    ['usage', 'chart', 'tabUsage', 0],
    ['tasks', 'list', 'tabTasks', snap?.tasks?.accounts?.reduce((n, a) => n + (!a.stale && !a.error ? a.open?.filter(task => task.action === 'claim' && !task.pending).length || 0 : 0), 0)],
    ['provider', 'layers', 'tabProvider', Object.entries(snap?.providers || {}).reduce((n, [id, p]) => n + providerStatus(id, p).count, 0)],
    ['routing', 'route', 'tabRouting', 0],
    ['settings', 'gear', 'tabSettings', 0],
    ['log', 'clock', 'tabLog', 0],
    ['live', 'activity', 'tabLive', 0],
  ]
  for (const [id, ic, labelKey, count] of tabs) {
    const btn = document.getElementById('tab-' + id)
    if (!btn) continue
    btn.setAttribute('tabindex', state.tab === id ? '0' : '-1')
    btn.setAttribute('aria-selected', state.tab === id ? 'true' : 'false')
    const kids = [icon(ic, 14), el('span', { text: t(labelKey) })]
    if (count) kids.push(el('span', { class: 'count', text: String(count) }))
    btn.replaceChildren.apply(btn, kids)
  }
  for (const name of PANEL_TABS) {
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
  const total = job.progress.total > 0 ? job.progress.total : 1
  const fill = el('span', { class: 'job-bar-fill' })
  fill.style.width = Math.min(100, Math.round((job.progress.done / total) * 100)) + '%'
  banner.replaceChildren(
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'job-text', text: jobHeadline(job) }),
    el('span', { class: 'job-progress', text: job.progress.done + '/' + job.progress.total }),
    el('span', { class: 'job-bar', 'aria-hidden': 'true' }, fill),
  )
}

// ---- render: accounts ------------------------------------------------------

function loginBusy() {
  return !!state.startingLogin || state.logins.size > 0
}

function loginButton(account) {
  const label = t(account ? 'relogin' : 'login')
  return el('button', {
    class: 'btn login-start ' + (account ? 'small' : 'primary'), type: 'button',
    'aria-label': account ? label + ' · ' + account.name : label,
    disabled: loginBusy() || !!state.removing,
    on: { click: () => {
      if (loginBusy() || state.removing) return
      state.confirmRemove = ''
      state.loginNotice = ''
      const site = account?.site || state.loginSite
      state.loginGeneration++
      state.startingLogin = { site, accountId: account?.id }
      postLogin(state.startingLogin, 'start', { site, ...(account && { accountId: account.id }) })
      syncPolling()
      render()
      document.documentElement.scrollTop = 0
    } },
  }, icon('login', 14), el('span', { text: label }))
}

// Accept a link only from the matching direct reply. Snapshots supply identifiers, never the URL.
function loginAddress(url, site) {
  if (typeof url !== 'string' || url.length > 8192 || !['workbuddy', 'workbuddy-ai'].includes(site)) return ''
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[^\s\\]*)$/i.exec(url)
  if (!match) return ''
  const hosts = site === 'workbuddy-ai' ? ['www.workbuddy.ai', 'workbuddy.ai'] : ['copilot.tencent.com', 'www.workbuddy.cn', 'workbuddy.cn']
  if (!hosts.includes(match[1].toLowerCase())) return ''
  let tail = match[2]
  // Inspect encoded keys, nested parameters and hash routes before using the
  // original link. Repeated escaping must not conceal a callback or a secret.
  try {
    for (let n = 0; n < 4 && tail.includes('%'); n++) tail = decodeURIComponent(tail)
  } catch (e) { return '' }
  if (/[\s\x00-\x1f\x7f%\\<>"']/u.test(tail) || /\/\/|(?:javascript|data|file|workbuddy):|\beyJ[\w-]+\.[\w-]+\./i.test(tail)) return ''
  const fragments = tail.split('#')
  if (fragments.length > 2 || (fragments[1] && !fragments[1].startsWith('/'))) return ''
  const path = fragments.map(s => s.split('?')[0]).join('/')
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(path) || /(?:^|[\/._-])(?:call-?back|redirect|return|(?:access|refresh|device|id)?token|code|exchange|refresh)(?:[\/._-]|$)/i.test(path)) return ''
  if (!/(?:^|[\/._-])(?:log-?in|sign-?in|sso|oauth2?|auth|authorize|authorization)(?:[\/._-]|$)/i.test(path)) return ''
  for (const param of tail.split(/[?#&;]/).slice(1)) {
    const key = param.split('=')[0].replace(/[^a-z0-9]/gi, '').toLowerCase()
    if (/(?:token|secret|password|passwd|credential|callback|redirect|session|cookie|apikey|bearer|ticket|signature)/.test(key) ||
        /^(?:(?:oauth|auth|authorization|grant|verification)?code|authorization|codeverifier|access|refresh|key|url|next|target|goto|continue|return|returnurl|returnto|dest|destination|jwt)$/.test(key)) return ''
  }
  return url
}

function renderLoginLink(login) {
  if (login.cancel || login.expiresAt <= Date.now()) return null
  if (login.otherPanel) return el('p', { class: 'hint', text: localText('登录网址仅在发起授权的面板显示。可在原浏览器完成，或取消后重新登录。',
    'The link is available only in the panel that started sign-in. Finish in the original browser or cancel and start again.') })
  if (!login.url && !login.linkRequested && !state.startingLogin && !panelGate.isHidden()) {
    login.linkRequested = true
    postLogin(login, 'link', { id: login.id })
  }
  const block = el('div', { class: 'login-link' })
  if (!login.url) {
    block.append(el('span', { class: 'hint', role: 'status', text: login.link ? localText('正在获取登录网址…', 'Getting sign-in link…')
      : localText('暂时无法显示登录网址，可在浏览器打开。', 'Link unavailable. You can still open the browser.') }))
    if (!login.link) block.append(el('button', { type: 'button', class: 'btn small login-link-retry',
      text: localText('重新获取网址', 'Get link again'), on: { click: () => sendLoginRequest(login, 'link') } }))
    return block
  }
  const title = localText('登录网址', 'Sign-in URL')
  const status = {
    auto: ['登录网址已自动复制', 'Sign-in URL copied automatically'],
    autoFailed: ['自动复制失败，请点复制或选中网址手动复制。', 'Automatic copy failed. Copy again or select the URL manually.'],
    copied: ['已复制登录网址', 'Sign-in URL copied'],
    failed: ['复制失败，请选中网址手动复制。', 'Could not copy. Select the URL to copy it manually.'],
  }[login.copyStatus]
  const copy = el('button', { class: 'btn small login-copy', type: 'button', disabled: !!login.copy,
    text: login.copy ? localText('正在复制…', 'Copying…') : localText('复制登录网址', 'Copy sign-in link'),
    on: { click: () => sendLoginRequest(login, 'copy') } })
  block.append(el('div', { class: 'login-link-head' }, el('strong', { text: title }), copy),
    el('textarea', { id: 'login-url-' + login.id, class: 'login-url', readonly: true, rows: 2, wrap: 'soft', dir: 'ltr',
      'aria-label': title, autocomplete: 'off', spellcheck: 'false', text: login.url,
      on: { focus: event => event.target.select() } }))
  if (status && !login.copy) block.append(el('span', { class: 'login-copy-status ' + (login.copyStatus.toLowerCase().includes('failed') ? 'failed' : 'ok'),
    role: 'status', text: localText(...status) }))
  block.append(el('span', { class: 'hint', text: localText('仅供本人本次授权使用，请勿分享。', 'Use this link only for your current sign-in. Keep it private.') }))
  return block
}

function renderLoginCard(login) {
  const active = login || state.startingLogin
  const target = active && state.snap.accounts.find(a => a.id === active.accountId)
  const title = active ? t(login ? 'pendingSection' : 'loginStarting') : t(state.snap.accounts.length ? 'addAccount' : 'noAccountsTitle')
  const hint = active ? (target ? t('pendingAccount', { name: target.name }) : t('pendingHint'))
    : t(state.snap.accounts.length ? 'addAccountHint' : 'loginIntro')
  const actions = el('div', { class: 'login-actions' })
  if (login) {
    actions.append(
      el('button', { class: 'btn', type: 'button', text: t('openBrowser'), disabled: !!(login.otherPanel || login.open || login.cancel),
        on: { click: () => sendLoginRequest(login, 'open') } }),
      el('button', { class: 'btn ghost login-cancel', type: 'button', text: t(login.cancel ? 'loginCancelling' : 'loginCancel'),
        disabled: !!login.cancel, on: { click: () => sendLoginRequest(login, 'cancel') } }),
    )
  } else if (!active) {
    const site = el('select', { class: 'input login-site', 'aria-label': t('loginSite') })
    for (const id of ['workbuddy', 'workbuddy-ai']) {
      site.append(el('option', { value: id, selected: id === state.loginSite, text: t(id === 'workbuddy' ? 'liveChina' : 'liveIntl') }))
    }
    site.addEventListener('change', () => { state.loginSite = site.value })
    actions.append(site, loginButton())
  }
  const notice = login?.error || (!active && state.loginNotice)
  return el('section', { class: 'card login-card' },
    el('div', { class: 'login-head', role: 'status' },
      el('h2', { class: 'section-title' }, active && el('span', { class: 'pulse', 'aria-hidden': 'true' }), title,
        active && el('span', { class: 'badge accent', text: t(active.site === 'workbuddy-ai' ? 'liveIntl' : 'liveChina') })),
      el('p', { class: 'hint login-status', text: hint })),
    actions,
    login && renderLoginLink(login),
    notice && el('div', { class: notice === 'loginEnded' ? 'hint' : 'account-error', role: 'alert', text: t(notice) }))
}

function accountRoutingEnabled(a) {
  if (typeof a.routingEnabled === 'boolean') return a.routingEnabled
  const accounts = state.snap && state.snap.settings && state.snap.settings.routing && state.snap.settings.routing.accounts
  const opt = accounts && accounts[a.id]
  return !opt || opt.enabled !== false
}

function renderModelLimits(a) {
  const list = Array.isArray(a.modelLimits) ? a.modelLimits : []
  const rows = []
  for (const l of list) {
    if (!l || typeof l !== 'object') continue
    const hasQuota = Number(l.quota) > 0
    const quota = fmtCtx(Number(l.quota) || 0) || '0'
    const used = fmtCtx(Number(l.used) || 0) || '0'
    const hours = typeof l.spanMs === 'number' && l.spanMs > 0 && l.spanMs < 86400000 ? Math.round(l.spanMs / 3600000) : 24
    const quotaText = hours >= 24 ? t('modelLimitQuotaDaily', { quota: quota }) : t('modelLimitQuotaWindow', { hours: String(hours), quota: quota })
    const stateText = l.blocked ? (l.upstreamLimited ? t('modelLimitUpstreamFull') : t('modelLimitReservePaused')) : ''
    const resetText = l.resetAt ? (l.resetSource === 'upstream' ? t('modelLimitUpstreamReset', { time: fmtTime(l.resetAt) }) : t('modelLimitResetAt', { time: fmtTime(l.resetAt) })) : ''
    // 0.4.26: a window upstream limited before local usage reached its quota is shown full and labelled.
    const upstreamShownFull = !!(l.upstreamLimited && Number(l.used) >= Number(l.quota) && l.usedSource !== 'upstream' && Number(l.quota) > 0)
    const valuesText = hasQuota
      ? quotaText + ' · ' + t('modelLimitUsed', { used: used }) + (l.calls ? ' · ' + t('modelLimitCalls', { n: l.calls }) : '') + (l.upstreamLimited ? ' · ' + t(l.upstreamLimited && l.used >= l.quota && l.used === l.quota ? 'modelLimitUpstreamFullNote' : 'modelLimitUpstreamNote') : '')
      : (l.blocked ? (l.upstreamLimited ? t('modelLimitUpstreamFull') : t('modelLimitReservePaused')) : '')
    rows.push(el('div', { class: 'account-model-limit' + (l.blocked ? ' is-limited' : ''), 'data-used-by': l.upstreamLimited ? 'upstream' : 'local' },
      el('div', { class: 'account-model-limit-head' },
        el('span', { class: 'account-model-limit-name', text: String(l.name || l.model || '') }),
        l.estimated ? el('span', { class: 'account-model-limit-tag', text: t('modelLimitEstimated'), title: t('modelLimitEstimatedTitle') }) : null,
        l.upstreamLimited ? el('span', { class: 'account-model-limit-tag modelLimitUpstreamTag', text: t('modelLimitUpstreamTag'), title: t('modelLimitUpstreamTagTitle') }) : null,
        stateText ? el('span', { class: 'account-model-limit-state', text: stateText }) : null,
      ),
      valuesText ? el('div', { class: 'account-model-limit-values', text: valuesText }) : null,
      resetText ? el('div', { class: 'account-model-limit-reset', text: resetText }) : null,
    ))
  }
  if (!rows.length) return null
  return el('div', { class: 'account-model-limits', role: 'group', 'aria-label': t('modelLimitsLabel') + ' · ' + (a.name || '') },
    el('div', { class: 'account-model-limits-title', text: t('modelLimitsLabel') }),
    rows,
  )
}

/** True when a usable (not expired, not API-key) account's known balance is under the 20-credit reserve. */
function accountBalanceReserved(a) {
  if (!a || !hasCurrentAccess(a) || a.isKey) return false
  const total = a.credits && typeof a.credits.total === 'number' && Number.isFinite(a.credits.total) ? a.credits.total : null
  return total !== null && total < 20
}

function routingToggle(a) {
  if (!hasCurrentAccess(a)) return null
  const enabled = accountRoutingEnabled(a)
  const busy = state.togglingRouting.has(a.id)
  return el('button', {
    class: 'routing-toggle ' + (enabled ? 'is-on' : 'is-off'), type: 'button',
    disabled: busy || state.removing === a.id,
    'aria-pressed': String(enabled), 'aria-label': t('routingToggleAria', { name: a.name }),
    title: t(enabled ? 'routingOnTitle' : 'routingOffTitle'),
    on: { click: () => {
      if (state.togglingRouting.has(a.id) || state.removing === a.id) return
      const requestId = ++state.draftSequence
      state.togglingRouting.set(a.id, requestId)
      clearRoutePreview()
      post({ type: 'account.toggle', id: a.id, enabled: !enabled, requestId })
      render()
    } },
  }, el('span', { class: 'routing-toggle-dot', 'aria-hidden': 'true' }),
  el('span', { text: busy ? '…' : t(enabled ? 'routingOnBtn' : 'routingOffBtn') }))
}

function beijingTime(at) {
  if (!Number.isFinite(at) || at <= 0 || at > 8e15) return ''
  return new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

function dailySlicePackages(credits) {
  if (!Array.isArray(credits?.dailySlicePackages)) return null
  const rows = []
  for (const pack of credits.dailySlicePackages) {
    if (!Number.isFinite(pack?.remain) || pack.remain < 0) continue
    const time = beijingTime(pack.expiresAt)
    rows.push(el('li', null, el('strong', { text: displayText(pack.name) || localText('分日额度包', 'Daily credit package') }),
      el('span', { text: t('usageCreditsUnit', { n: pack.remain }) }),
      time && el('span', { text: localText('到期 ', 'Expires ') + time.slice(0, 16) + ' UTC+8' })))
  }
  return rows.length ? el('div', { class: 'daily-credits' },
    el('strong', { text: localText('分日额度包', 'Daily credit packages') }), el('ul', {}, rows)) : null
}

function accountTags(account) {
  return Array.isArray(account.tags) ? [...new Set(account.tags.map(displayText).map(s => s.trim()).filter(Boolean))] : []
}

function tagEditor(account) {
  const edit = state.tagEdits.get(account.id)
  if (!edit) return null
  const cancel = () => { if (!edit.requestId) { state.tagEdits.delete(account.id); render() } }
  const save = () => {
    if (edit.requestId || state.tagEdits.get(account.id) !== edit) return
    const tags = [...new Set(edit.value.split(/[,，]/).map(s => s.trim()).filter(Boolean))]
    if (tags.length > 20 || tags.some(tag => Array.from(tag).length > 32 || /[\x00-\x1f\x7f]/.test(tag))) {
      showToast(localText('每个账号最多 20 个标签，每个标签最多 32 个字符。', 'Use up to 20 tags per account, 32 characters each.'), 'error')
      return
    }
    if (tags.some(tag => displayText(tag) !== tag)) {
      showToast(localText('请勿将凭据或地址用作标签', 'Keep credentials and URLs out of tags.'), 'error')
      return
    }
    edit.sent = edit.value
    edit.requestId = ++state.draftSequence
    edit.error = false
    post({ type: 'account.tags', id: account.id, tags, requestId: edit.requestId })
    render()
  }
  const field = el('input', { class: 'input tag-input', id: 'tags-' + account.id, value: edit.value, autocomplete: 'off',
    'aria-label': localText('标签', 'Tags') + ' · ' + account.name, placeholder: localText('用逗号分隔，留空清除', 'Comma-separated, blank to clear') })
  field.addEventListener('input', () => { edit.value = field.value })
  field.addEventListener('keydown', e => {
    if (e.isComposing) return
    if (e.key === 'Enter') save()
    if (e.key === 'Escape') cancel()
  })
  return el('div', { class: 'tag-editor' }, field,
    el('button', { class: 'btn small primary tags-save', type: 'button', text: localText('保存标签', 'Save tags'), disabled: !!edit.requestId, on: { click: save } }),
    el('button', { class: 'btn small ghost', type: 'button', text: t('cancel'), disabled: !!edit.requestId, on: { click: cancel } }),
    edit.error && el('span', { class: 'account-error', role: 'alert', text: localText('标签保存失败，请检查后重试。', 'Could not save tags. Check them and retry.') }))
}

const FILTER_FIELDS = { tier: ['档位', 'Tier'], tags: ['标签', 'Tags'], calls: ['调用', 'Calls'], status: ['状态', 'Status'],
  tasks: ['任务', 'Tasks'], activity: ['活动', 'Activity'], channel: ['渠道', 'Channel'] }
const FILTER_OPTIONS = {
  personal: ['个人', 'Personal'], enterprise: ['企业', 'Enterprise'], legacy: ['历史密钥账号', 'Legacy key'],
  usable: ['可用', 'Available'], off: ['停用', 'Disabled'], unavailable: ['不可用', 'Unavailable'],
  signed: ['已登录', 'Signed in'], login: ['待登录', 'Sign-in required'], renewing: ['等待续期', 'Awaiting renewal'],
  paused: ['授权暂时受限', 'Authorization paused'], limited: ['额度或冷却限制', 'Quota or cooldown'],
  disabled: ['账号已停用', 'Account disabled'], taskPaused: ['任务已暂停', 'Tasks paused'],
  daily: ['签到与奖励', 'Check-in & rewards'], checkin: ['仅签到', 'Check-in only'], none: ['不适用', 'Not applicable'],
  success: ['今日已签', 'Checked in today'], failed: ['签到失败', 'Check-in failed'], blocked: ['签到受限', 'Check-in restricted'],
  inactive: ['无签到活动', 'No check-in activity'], ineligible: ['无签到资格', 'Ineligible for check-in'],
  unknown: ['暂无记录', 'No record'], reward: ['有待领奖励', 'Rewards available'], pending: ['结果待核对', 'Pending verification'],
}

function accountFields(a, tasks) {
  const tags = accountTags(a)
  const limited = accountBalanceReserved(a) || a.routingBlocks?.length || a.modelLimits?.some(m => m.blocked)
  const status = a.disabled ? 'disabled' : needsLogin(a) ? 'login' : a.authPaused || a.authState === 'catalog-refused' ? 'paused' : a.expired ? 'renewing' : limited ? 'limited' : 'signed'
  const calls = a.disabled || manuallyDisabled(a) ? 'off' : participatesInRouting(a) ? 'usable' : 'unavailable'
  const personal = personalAccount(a)
  const scope = !personal ? 'none' : a.authPaused ? 'paused' : tasksPaused(a) ? 'taskPaused' : a.intl || a.site === 'workbuddy-ai' ? 'checkin' : 'daily'
  const outcome = a.checkin?.day === bjToday() ? a.checkin.outcome : ''
  const activity = [!personal ? 'none' : accountCheckedToday(a) ? 'success'
    : ['failed', 'blocked', 'inactive', 'ineligible'].includes(outcome) ? outcome : 'unknown']
  if (scope === 'daily' && tasks) {
    if (!tasks.stale && !tasks.error && tasks.open?.some(t => t.action === 'claim' && !t.pending && !t.locked)) activity.push('reward')
    if (tasks.open?.some(t => t.pending) || Object.values(tasks.sections || {}).some(s => s.pending?.length)) activity.push('pending')
  }
  const tier = accountTier(a)
  return { tier: [tier ? 'tier-' + displayText(tier) : a.isKey ? 'legacy' : a.enterprise ? 'enterprise' : 'personal'],
    tags: tags.length ? tags : [''], calls: [calls], status: [status], tasks: [scope], activity, channel: [a.site] }
}

function accountTier(a) {
  if (typeof a.tier === 'string') return a.tier
  return a.tier?.package || (typeof a.tier?.paid === 'boolean' ? a.tier.paid ? 'Paid' : 'Free' : '')
}

function optionLabel(key, value) {
  if (key === 'tags') return value || localText('无标签', 'Untagged')
  if (key === 'channel') return routeSiteName(value)
  if (key === 'tier' && value.startsWith('tier-')) return value.slice(5)
  return localText(...FILTER_OPTIONS[value])
}

function matchesFilters(fields, except) {
  for (const [key, selected] of state.filters) {
    if (key !== except && !fields[key].some(value => selected.has(value))) return false
  }
  return true
}

function filterChoices(rows, key) {
  const selected = state.filters.get(key) || new Set()
  // Each column counts matches of every other column, retaining selected zero-count options.
  const counts = new Map([...selected].map(value => [value, 0]))
  for (const { fields } of rows) {
    if (!matchesFilters(fields, key)) continue
    for (const value of fields[key]) counts.set(value, (counts.get(value) || 0) + 1)
  }
  const options = [...counts].map(([value, count]) => ({ value, count, name: optionLabel(key, value) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, lang()))
  const title = localText(...FILTER_FIELDS[key])
  const apply = next => {
    if (next.size) state.filters.set(key, next)
    else state.filters.delete(key)
    render()
  }
  const close = () => {
    state.filterField = ''
    render()
    document.getElementById('filter-' + key)?.focus()
  }
  const query = el('input', { type: 'search', class: 'input filter-search', id: 'filter-search', value: state.filterQuery,
    'aria-label': localText('搜索', 'Search ') + title, placeholder: localText('搜索', 'Search ') + title })
  const list = el('div', { class: 'filter-list' })
  const shown = () => options.filter(o => o.name.toLowerCase().includes(state.filterQuery.trim().toLowerCase()))
  const toggle = (set, value) => set.has(value) ? set.delete(value) : set.add(value)
  const paint = () => {
    const kids = shown().map(({ name, value, count }, index) => {
      const check = el('input', { type: 'checkbox', id: 'filter-option-' + index, 'aria-label': name })
      check.checked = selected.has(value)
      check.addEventListener('change', () => {
        const next = new Set(selected)
        if (check.checked) next.add(value)
        else next.delete(value)
        apply(next)
      })
      return el('div', { class: 'filter-option' }, el('label', null, check, el('span', { text: name }),
        el('b', { class: 'filter-count', text: String(count) })),
      el('button', { class: 'btn small ghost filter-only', type: 'button', text: localText('仅选', 'Only'),
        'aria-label': localText('仅选 ', 'Only ') + name, on: { click: () => apply(new Set([value])) } }))
    })
    list.replaceChildren(...(kids.length ? kids : [el('p', { class: 'hint', text: localText('没有匹配选项', 'No matching options') })]))
  }
  query.addEventListener('input', () => { state.filterQuery = query.value; paint() })
  paint()
  const bulk = invert => {
    const next = new Set(selected)
    if (!invert && !state.filterQuery.trim()) return apply(new Set())
    for (const { value } of shown()) {
      if (invert) toggle(next, value)
      else next.add(value)
    }
    apply(next)
  }
  return el('div', { class: 'filter-choices', id: 'filter-choices', role: 'group', 'aria-label': title,
    on: { keydown: e => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close() } } } },
  el('div', { class: 'filter-tools' }, query,
    taskButton(localText('全选', 'Select all'), () => bulk(false)), taskButton(localText('反选', 'Invert'), () => bulk(true)),
    taskButton(localText('清空', 'Clear'), () => apply(new Set())), taskButton(localText('完成', 'Done'), close, false, true)), list)
}

function accountFilters(rows, count) {
  const bar = el('div', { class: 'filter-tools' }, el('span', { class: 'filter-summary', role: 'status' },
    icon('filter', 14), el('strong', { text: count + ' / ' + rows.length })))
  const group = el('section', { class: 'card account-filters', 'aria-label': localText('查找账号', 'Filter accounts') }, bar)
  for (const [key, label] of Object.entries(FILTER_FIELDS)) {
    const open = state.filterField === key, selected = state.filters.get(key)
    const summary = selected ? [...selected].map(value => optionLabel(key, value)).join(', ') : ''
    bar.append(el('button', { id: 'filter-' + key, class: 'btn small filter-field', type: 'button', 'aria-expanded': String(open),
      'aria-controls': open ? 'filter-choices' : null, 'data-active': String(!!selected), title: summary || localText(...label),
      on: { click: () => {
        state.filterField = open ? '' : key
        state.filterQuery = ''
        render()
        if (!open) document.getElementById('filter-search')?.focus()
      } } }, el('span', { text: localText(...label) }), selected && el('b', { text: String(selected.size) }), icon(open ? 'chevronUp' : 'chevronDown', 12)))
  }
  if (state.filters.size) bar.append(taskButton(localText('清空条件', 'Clear filters'), () => {
    state.filters.clear()
    state.filterQuery = ''
    render()
  }))
  if (state.filterField) group.append(filterChoices(rows, state.filterField))
  return group
}

function accountActions(a) {
  const row = el('div', { class: 'account-actions' })
  if (state.confirmRemove === a.id) {
    row.append(
      el('p', { class: 'remove-warning', role: 'alert', text: t('removeWarning', { name: a.name }) }),
      el('button', { class: 'btn small', type: 'button', text: t('cancel'), on: { click: () => { state.confirmRemove = ''; render() } } }),
      el('button', { class: 'btn small danger', type: 'button', text: t('confirmRemove'), on: { click: () => {
        if (state.confirmRemove !== a.id || loginBusy() || state.removing) return
        state.confirmRemove = ''
        state.removing = a.id
        post({ type: 'account.remove', id: a.id })
        render()
      } } }))
    return row
  }
  const refreshing = state.refreshing.has(a.id)
  row.append(accountCheckinButton(a))
  if (canRefresh(a)) row.append(el('button', {
    class: 'btn small', type: 'button', disabled: refreshing || state.snap.busy || state.removing === a.id,
    on: { click: () => {
      state.refreshing.add(a.id)
      post({ type: 'account.refresh', id: a.id })
      render()
    } },
  }, icon('refresh', 14), el('span', { text: refreshing ? '…' : t('refreshAccount') })))
  if (!a.isKey && !a.disabled && (needsLogin(a) || a.authState === 'catalog-refused' || a.taskPauseKind === 'auth') && !loginBusy()) row.append(loginButton(a))
  if (a.loginWarmupUntil > state.snap.now) row.append(el('button', {
    class: 'btn small end-warmup', type: 'button', text: localText('结束预热', 'End warm-up'),
    on: { click: () => post({ type: 'account.endWarmup', id: a.id, until: a.loginWarmupUntil }) },
  }))
  if (!a.isKey && !state.tagEdits.has(a.id)) row.append(el('button', {
    type: 'button', class: 'btn small ghost tags-edit', text: localText('编辑标签', 'Edit tags'),
    'aria-label': localText('编辑标签', 'Edit tags') + ' · ' + a.name,
    on: { click: () => {
      state.tagEdits.set(a.id, { value: accountTags(a).join(', ') })
      render()
      document.getElementById('tags-' + a.id)?.focus()
    } },
  }))
  row.append(el('button', {
    class: 'btn small ghost account-remove', type: 'button', disabled: loginBusy() || !!state.removing,
    text: t(state.removing === a.id ? 'removing' : 'remove'),
    on: { click: () => {
      if (loginBusy() || state.removing) return
      state.confirmRemove = a.id
      render()
    } },
  }))
  return row
}

function catalogueCheckText(check) {
  const labels = { ok: ['正常', 'Valid'], empty: ['空目录', 'Empty catalogue'], revoked: ['授权已撤销', 'Grant revoked'],
    unusable: ['需重新登录', 'Sign-in required'], challenge: ['令牌核验失败', 'Bearer rejected'], unauthorized: ['鉴权待核实', 'Authorization unverified'],
    verification: ['需要官方验证', 'Official verification required'], denied: ['无目录权限', 'Catalogue access denied'],
    server: ['服务暂时异常', 'Temporary server failure'], business: ['业务拒绝', 'Business refusal'],
    format: ['目录格式异常', 'Incompatible catalogue'], network: ['网络异常', 'Network failure'], failed: ['核验失败', 'Check failed'] }
  return localText('目录核验：', 'Catalogue check: ') + localText(...(labels[check.kind] || labels.failed)) +
    (check.httpStatus ? ' · HTTP ' + check.httpStatus : '') + (check.code ? ' · code ' + check.code : '') + ' · ' + fmtTime(check.at)
}

/** @param {{kind:string, model:string, at:number, httpStatus:number, tools:number} | null} chat */
function chatCheckText(chat) {
  if (!chat) return localText('聊天：保留记录中暂无本次登录的结果；目录成功不代表聊天通过',
    'Chat: no retained result for this sign-in; a valid catalogue does not verify chat')
  const result = chat.kind === 'delivered' ? localText('已交付', 'Delivered') : chat.kind === 'channel-rejected'
    ? localText('本次调用渠道被拒绝 · 11128 · 未重试', 'Channel rejected for this request · 11128 · Not retried') : localText('失败', 'Failed')
  return localText('最近聊天：', 'Last chat: ') + result + ' · ' + displayText(chat.model) + ' · HTTP ' + chat.httpStatus +
    ' · ' + localText('工具 ', 'Tools ') + chat.tools + ' · ' + fmtTime(chat.at)
}

function renderAccountCard(a) {
  const intl = a.intl || a.site === 'workbuddy-ai'
  const pending = state.startingLogin?.accountId === a.id || [...state.logins.values()].some(l => l.accountId === a.id)
  const badges = [el('span', { class: 'badge ' + (intl ? 'info' : 'accent'), text: t(intl ? 'liveIntl' : 'liveChina') })]
  if (pending) badges.push(el('span', { class: 'badge info', text: t('pendingSection') }))
  else if (a.disabled) badges.push(el('span', { class: 'badge warning', text: localText(...FILTER_OPTIONS.disabled) }))
  else if (needsLogin(a)) badges.push(el('span', { class: 'badge danger', text: t(a.isKey ? 'expired' : 'loginRequired') }))
  else if (a.authPaused) badges.push(el('span', { class: 'badge warning', text: t('authPaused') }))
  else if (a.expired) badges.push(el('span', { class: 'badge warning', text: t('awaitingRenewal') }))
  else if (a.authState === 'catalog-refused') badges.push(el('span', { class: 'badge warning', text: localText('目录鉴权失败 · 暂不可用', 'Catalogue authorization failed · Unavailable') }))
  else if (!a.isKey) badges.push(el('span', { class: 'badge success', text: t('signedIn') }))
  if (!a.disabled && !hasCurrentAccess(a) && manuallyDisabled(a)) badges.push(el('span', { class: 'badge warning', text: t('routingOffBtn') }))
  const reserved = accountBalanceReserved(a)
  if (reserved) badges.push(el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }))
  if (a.enterprise) badges.push(el('span', { class: 'badge info', text: t('enterprise') + (a.enterpriseName ? ' · ' + a.enterpriseName : '') }))
  if (accountTier(a)) badges.push(el('span', { class: 'badge', text: displayText(accountTier(a)) }))
  if (a.loginWarmupUntil > state.snap.now) badges.push(el('span', { class: 'badge info',
    text: localText('预热至 ', 'Warm-up until ') + fmtTime(a.loginWarmupUntil) }))
  if (a.isKey) badges.push(el('span', { class: 'badge info', text: t('keyBadge') }))
  for (const tag of accountTags(a)) badges.push(el('span', { class: 'badge account-tag', text: tag }))

  const meta = []
  if (Number.isFinite(a.credits?.total)) {
    meta.push(el('span', null, el('b', { text: String(a.credits.total) }), ' ' + t('credits')))
    if (a.credits.at) meta.push(el('span', { text: t('creditsUpdated', { time: fmtTime(a.credits.at) }) }))
  } else if (a.isKey) meta.push(el('span', { text: t('keyNoCredits') }))
  const points = a.credits?.resourcePointsRemain
  if (Number.isFinite(points) && points >= 0) meta.push(el('span', { class: 'resource-points' },
    el('b', { text: String(points) }), localText('资源点（不计入积分）', 'Resource points (separate from credits)')))
  if (personalAccount(a)) {
    const checked = accountCheckedToday(a)
    if (a.streak && !(checked && a.checkin.outcome === 'claimed' && a.checkin.streak)) meta.push(el('span', { text: t('streak', { n: a.streak.days }) }))
    meta.push(el('span', { class: checked ? 'ok' : '', text: checkinText(a) }))
    if (tasksPaused(a)) meta.push(el('span', { text: taskPauseText(a) }))
  }
  if (hasCurrentAccess(a) && a.chatAuthorized !== false && a.expiresAt) meta.push(el('span', { text: t('tokenValidUntil', { time: fmtDate(a.expiresAt) }) }))

  return el('article', { class: 'card account-card' + (manuallyDisabled(a) ? ' routing-disabled' : '') },
    el('div', { class: 'account-head' }, el('span', { class: 'account-name', text: a.name }), routingToggle(a),
      el('div', { class: 'account-badges' }, badges)),
    meta.length ? el('div', { class: 'account-meta' }, meta) : null,
    dailySlicePackages(a.credits),
    a.expiredReason && a.expired ? el('div', { class: 'hint', text: displayText(a.expiredReason) }) : null,
    a.catalogAuthFailure ? el('div', { class: 'hint account-auth-check', text: catalogueCheckText(a.catalogAuthFailure) + localText(' · 请重新登录或在模型页重新验证', ' · Sign in again or recheck on Models') }) :
      a.catalogCheck ? el('div', { class: 'hint account-auth-check', text: catalogueCheckText(a.catalogCheck) }) : null,
    el('div', { class: 'hint account-chat-check', text: chatCheckText(a.lastChat) }),
    ...(a.routingBlocks || []).filter(b => b && (!b.model || !a.modelLimits?.some(r => r.blocked && r.model === b.model)))
      .map(b => el('div', { class: 'hint routing-block', text: [b.model, routeReason(b.reason),
        b.until && localText('恢复时间 ', 'Resumes ') + fmtTime(b.until)].filter(Boolean).join(' · ') })),
    a.lastError && hasCurrentAccess(a) && !a.authPaused ? el('div', { class: 'account-error', text: displayText(a.lastError) }) : null,
    reserved ? el('p', { class: 'balance-reserve-hint', role: 'note', text: t('balanceReserveHint') }) : null,
    renderModelLimits(a), tagEditor(a), accountActions(a))
}

// Today's live rows in Beijing hours, used by the "credits used today" KPI sparkline.
function panelHourly(rows, now) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const nowMs = num(now) === null ? Date.now() : now
  const day = new Date(nowMs + 8 * 3600000).toISOString().slice(0, 10)
  const list = []
  for (let hour = 0; hour < 24; hour++) list.push({ hour: hour, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 })
  for (const r of Array.isArray(rows) ? rows : []) {
    const at = r && num(r.startedAt)
    if (at === null || at <= 0) continue
    const d = new Date(at + 8 * 3600000)
    if (d.toISOString().slice(0, 10) !== day) continue
    const b = list[d.getUTCHours()]
    b.calls++
    if (r.state === 'done') {
      b.ok++
      b.credits += num(r.credits) || 0
      const usage = r.usage || {}
      b.tokens += num(usage.total_tokens) || 0
    } else if (r.state === 'failed') b.failed++
  }
  let credits = 0, calls = 0, tokens = 0
  for (const b of list) { credits += b.credits; calls += b.calls; tokens += b.tokens }
  const kind = credits > 0 ? 'credits' : tokens > 0 ? 'tokens' : 'calls'
  return {
    list: list,
    kind: kind,
    total: kind === 'credits' ? credits : kind === 'tokens' ? tokens : calls,
    nowHour: new Date(nowMs + 8 * 3600000).getUTCHours(),
  }
}

function statCard(label, value, extras) {
  return el('div', { class: 'stat' },
    el('div', { class: 'stat-label', text: label }),
    el('div', { class: 'stat-value', text: value }),
    ...(extras || []),
  )
}

function statBar(parts) {
  const bar = el('span', { class: 'stat-bar', 'aria-hidden': 'true' })
  for (const [cls, part] of parts) {
    if (!(part > 0)) continue
    const seg = el('span', { class: 'stat-bar-seg ' + cls })
    seg.style.width = Math.min(100, Math.round(part * 1000) / 10) + '%'
    bar.append(seg)
  }
  return bar
}

function statSpark(hourly) {
  const values = hourly.list.map((b) => (hourly.kind === 'credits' ? b.credits : hourly.kind === 'tokens' ? b.tokens : b.calls))
  const max = values.reduce((m, v) => Math.max(m, v), 0)
  const wrap = el('div', { class: 'stat-spark', role: 'img', 'aria-label': t('statSparkTip', { h: '', n: hourly.total }) })
  hourly.list.forEach((b, i) => {
    const value = values[i]
    const bar = el('span', { class: 'stat-spark-bar' + (value > 0 ? '' : ' zero') + (b.hour === hourly.nowHour ? ' now' : '') })
    bar.style.height = value > 0 && max > 0 ? Math.max(10, Math.round((value / max) * 100)) + '%' : '2px'
    wrap.append(el('span', { class: 'stat-spark-col', title: t('statSparkTip', { h: pad2(b.hour), n: b.calls }) }, bar))
  })
  return wrap
}

function toggleStatusbarPin() {
  const snap = state.snap
  if (!snap) return
  const pinned = !(snap.settings && snap.settings.statusbarPin === false)
  if (!snap.settings) snap.settings = {}
  snap.settings.statusbarPin = !pinned
  render()
  post({ type: 'statusbar.pin', enabled: !pinned, locale: lang() === 'zh' ? 'zh-CN' : 'en' })
}

// File selection, encryption and writing stay in the host. Only counts and an export basename reach this view.
const BACKUP_ACTION = { import: 'account.backup.import', export: 'account.backup.export' }

function backupReply(msg) {
  const op = state.backup
  const error = msg.type === 'error' && op?.pending && op.requestId === msg.requestId
  if (!error && !Object.values(BACKUP_ACTION).includes(msg.saved)) return false
  if (!op?.pending || (!error && op.type !== msg.saved) || op.requestId !== msg.requestId) return true
  op.pending = false
  clearTimeout(op.timer)
  const summary = msg.backup
  if (msg.type !== 'snapshot' || !summary || !msg.data) {
    op.failed = true
    op.code = msg.code
    markPanelDirty(['accounts'])
    return true
  }
  op.cancelled = summary.cancelled === true
  if (!op.cancelled) {
    for (const key of ['count', 'added', 'skipped', 'needsLogin']) {
      if (Number.isSafeInteger(summary[key]) && summary[key] >= 0) op[key] = summary[key]
    }
    const name = summary.fileName
    if (op.type === BACKUP_ACTION.export && typeof name === 'string' && /^[\p{L}\p{N}_.() -]{1,150}$/u.test(name) && displayText(name) === name) op.fileName = name
  }
  return false
}

function backupStatus(op) {
  const importing = op.type === BACKUP_ACTION.import
  if (op.pending) return importing ? localText('请在系统窗口中选择账号备份，90 秒后超时。', 'Choose a backup in the system file picker within 90 seconds.')
    : localText('正在加密并保存到下载目录…', 'Encrypting and saving to Downloads…')
  if (op.cancelled) return importing ? localText('已取消导入', 'Import cancelled') : localText('已取消导出', 'Export cancelled')
  if (op.failed && op.code === 'backup_timeout') return localText('操作超时。请核对账号和下载目录后重试。', 'Timed out. Check accounts and Downloads before trying again.')
  if (op.failed && op.code === 'backup_busy') return localText('另一项备份操作正在进行，请稍后重试。', 'Another backup operation is in progress. Try again later.')
  if (op.failed && op.code === 'backup_unavailable') return localText('请检查 Windows x64 伴随程序版本与权限。', 'Check the Windows x64 companion version and permissions.')
  if (op.failed && op.code === 'backup_rollback') return localText('还原中断，请刷新并核对账号。', 'Restore interrupted. Refresh and verify your accounts.')
  if (op.failed) return importing ? localText('导入失败。请检查备份格式和当前 Windows 用户后重试。',
    'Import failed. Check the backup format and Windows user, then retry.')
    : localText('导出失败。请检查下载目录的写入权限后重试。', 'Export failed. Check write access to Downloads and retry.')
  if (!importing) return [localText('已导出到下载目录', 'Exported to Downloads'),
    op.count !== undefined && (op.count + localText(' 个账号', op.count === 1 ? ' account' : ' accounts')), op.fileName].filter(Boolean).join(' · ')
  const parts = [!op.added && op.skipped ? localText('没有新增账号', 'No new accounts') : localText('导入完成', 'Import complete')]
  if (op.added !== undefined) parts.push(localText('新增 ', 'Added ') + op.added)
  if (op.skipped) parts.push(localText('重复或跳过 ', 'Duplicate or skipped ') + op.skipped)
  if (op.needsLogin) parts.push(localText('需重新登录 ', 'Sign-in required ') + op.needsLogin)
  return parts.join(' · ')
}

function accountBackup() {
  const op = state.backup
  const button = action => {
    const importing = action === 'import', type = BACKUP_ACTION[action]
    const label = importing ? localText('一键导入', 'Import accounts') : localText('一键导出', 'Export accounts')
    const processing = importing ? localText('导入中…', 'Importing…') : localText('导出中…', 'Exporting…')
    const disabled = !!op?.pending || (!importing && !state.snap.accounts.length)
    return el('button', { class: 'btn small backup-' + action, type: 'button', disabled, id: 'backup-' + action,
      text: op?.pending && op.type === type ? processing : label, 'aria-describedby': 'backup-note', on: { click: () => {
        if (disabled || state.backup?.pending || panelGate.isHidden()) return
        const requestId = ++state.draftSequence
        const timer = setTimeout(() => {
          if (state.backup?.pending && state.backup.requestId === requestId) {
            backupReply({ type: 'error', requestId, code: 'backup_timeout' })
          }
        }, 120000)
        state.backup = { type, requestId, pending: true, timer }
        post({ type, requestId })
        render()
      } } })
  }
  return el('section', { class: 'account-backup', 'aria-label': localText('账号备份', 'Account backup') },
    el('p', { id: 'backup-note', class: 'hint', text: localText('加密的 .wbbackup 仅限原电脑同一 Windows 用户还原。旧版 v1 文件仅还原账号资料。新增账号需重新登录，已有账号不变。',
      'Encrypted .wbbackup files require the same Windows user on the original PC. Older v1 files restore profiles only. New accounts require WorkBuddy sign-in. Existing accounts stay unchanged.') }),
    el('div', { class: 'btn-row', 'aria-busy': String(!!op?.pending) }, button('import'), button('export')),
    op && el('div', { class: 'backup-status ' + (op.failed ? 'account-error' : 'hint'), role: op.failed ? 'alert' : 'status', text: backupStatus(op) }))
}

function renderAccounts(panel) {
  const snap = state.snap
  const kids = state.logins.size ? Array.from(state.logins.values(), renderLoginCard) : [renderLoginCard()]
  kids[0].append(accountBackup())
  const accounts = snap.accounts
  const signedIn = accounts.filter(hasCurrentAccess)
  const routingActive = accounts.filter(participatesInRouting).length
  const disabled = signedIn.filter(manuallyDisabled).length
  const personal = accounts.filter(personalAccount)
  const checked = personal.filter(accountCheckedToday).length
  const credited = signedIn.filter(a => Number.isFinite(a.credits?.total))
  const total = credited.reduce((sum, a) => sum + a.credits.total, 0)
  const used = snap.creditUsage
  const usedTotal = used && typeof used.total === 'number' && Number.isFinite(used.total) ? used.total : null
  const usedEst = used && typeof used.estimated === 'number' && Number.isFinite(used.estimated) ? used.estimated : 0
  const usedCount = used && typeof used.count === 'number' && Number.isFinite(used.count) ? used.count : 0
  const round2 = (n) => String(Math.round(n * 100) / 100)
  const usedSub = []
  if (usedCount > 0) usedSub.push(t('statUsedTodayCount', { n: usedCount }))
  if (usedEst > 0) usedSub.push(t('statUsedTodayEst', { n: round2(usedEst) }))
  const n = accounts.length
  const aliveShare = n ? signedIn.length / n : 0
  const checkedShare = personal.length ? checked / personal.length : 0
  const routeShare = signedIn.length ? routingActive / signedIn.length : 0
  const hourly = panelHourly(snap.live || [], snap.now || Date.now())

  if (n) kids.push(
    el(
      'div',
      { class: 'stats stats-5' },
      statCard(t('statAccounts'), String(n), [statBar([['accent', aliveShare], ['bad', 1 - aliveShare]])]),
      statCard(t('statAlive'), String(routingActive), [
        statBar([['ok', routeShare], ['idle', 1 - routeShare]]),
        disabled ? el('div', { class: 'stat-sub', text: t('statRoutingSub', { n: disabled }) }) : null,
      ]),
      statCard(t('statChecked'), personal.length ? checked + '/' + personal.length : '—', [statBar([['accent', checkedShare]])]),
      statCard(t('statCredits'), credited.length ? String(Math.round(total * 100) / 100) : '—', []),
      el('div', { class: 'stat stat-used', title: t('statUsedToday') },
        el('div', { class: 'stat-label', text: t('statUsedToday') }),
        el('div', { class: 'stat-value', text: usedTotal === null ? '—' : round2(usedTotal) }),
        statSpark(hourly),
        usedSub.length ? el('div', { class: 'stat-sub', text: usedSub.join(' · ') }) : null,
      ),
    ),
  )

  if (n) {
    const pinned = snap.settings?.statusbarPin !== false
    kids.push(el('div', { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('accountSection') }),
      el('button', {
        class: 'btn ghost pin-toggle ' + (pinned ? 'is-on' : 'is-off'),
        type: 'button', role: 'switch', 'aria-checked': String(pinned),
        'aria-label': t('pinComposer'), title: t('pinComposerHint'),
        on: { click: toggleStatusbarPin },
      }, el('span', { class: 'pin-toggle-dot', 'aria-hidden': 'true' }), el('span', { text: t('pinComposer') })),
    ))
    const byId = new Map((snap.tasks?.accounts || []).map(row => [row.id, row]))
    const rows = accounts.map(a => ({ account: a, fields: accountFields(a, byId.get(a.id)) }))
    const matches = rows.filter(row => matchesFilters(row.fields))
    kids.push(accountFilters(rows, matches.length))
    const unchecked = matches.map(row => row.account).filter(canQuickCheckin)
    if (unchecked.length) kids.push(el('div', { class: 'btn-row' }, batchButton('quickCheckin', unchecked),
      taskHint(localText('仅处理当前列表中今日未签的个人账号。', 'Only unchecked personal accounts in these results.'))))
    if (state.taskBatch?.action === 'quickCheckin') kids.push(batchProgress())
    const cards = el('div', { class: 'cards' })
    for (const row of matches) cards.append(renderAccountCard(row.account))
    if (!matches.length) cards.append(el('p', { class: 'hint', text: localText('没有符合查找条件的账号', 'No matching accounts') }))
    kids.push(cards)
  }
  kids.push(el('p', { class: 'hint', text: t('privacyNote') }))
  panel.replaceChildren.apply(panel, kids)
}

function renderJobCard(job, retryable = []) {
  const card = el('div', { class: 'card' })
  card.append(
    el(
      'div',
      { class: 'job-state' },
      el('span', { class: 'badge ' + (job.state === 'done' ? 'success' : job.state === 'failed' ? 'danger' : job.state === 'running' ? 'info' : 'warning'), text: jobStateLabel(job) }),
      el('span', { class: 'hint', text: (job.kind === 'checkin' ? t('checkinJob') : t('refreshAll')) + ' · ' + (job.finishedAt ? fmtTime(job.finishedAt) : fmtTime(job.startedAt)) }),
    ),
  )
  if (job.message) card.append(el('p', { class: 'job-msg', text: displayText(job.message) }))
  if (job.results && job.results.length) {
    const list = el('div', { class: 'result-list' })
    for (const r of job.results) {
      const retry = retryable.find(a => a.id === r.accountId)
      list.append(
        el(
          'div',
          { class: 'result' + (r.ok ? '' : ' fail') },
          el('span', { class: 'result-mark' }, icon(r.ok ? 'checkCircle' : 'alert', 15)),
          el(
            'div',
            { class: 'result-body' },
            el('div', { class: 'result-name', text: (r.accountName || '') + (r.siteShort ? ' · ' + r.siteShort : '') }),
            el('div', { class: 'result-text', text: displayText(r.text) }),
          ),
          retry && !r.ok && batchButton('retryFailed', [retry], true),
        ),
      )
    }
    card.append(list)
  }
  return card
}

// Reading or filtering tasks never starts a write. The host checks eligibility again on explicit actions.
function localText(zh, en) { return lang() === 'en' ? en : zh }

/** @param {string} text @param {(event:MouseEvent) => void} click @param {boolean} [disabled] @param {boolean} [primary] */
function taskButton(text, click, disabled, primary) {
  return el('button', { class: 'btn small ' + (primary ? 'primary' : 'ghost'), type: 'button', disabled, on: { click }, text })
}

function taskPanel(title, actions, body, extra = '') {
  return el('section', { class: 'tc-panel ' + extra },
    el('header', { class: 'tc-head' }, el('h3', { text: title }), actions), body)
}

function taskHint(text) { return el('div', { class: 'tc-note', text }) }

function taskDay(at) { return Math.floor((at + 8 * 3600000) / 86400000) }

function taskNext(snap) {
  const next = snap.schedule?.nextCheckin
  if (!next) return ''
  return t('scheduleNext', { day: taskDay(next.at) === taskDay(snap.now || Date.now()) ? t('scheduleToday') : t('scheduleTomorrow'), clock: next.clock })
}

function taskSchedule(accounts) {
  const snap = state.snap, settings = snap.settings || {}
  const body = el('div', { class: 'tc-sites' })
  const next = taskNext(snap)
  for (const intl of [false, true]) {
    const siteAccounts = accounts.filter(a => !a.authPaused && !tasksPaused(a) && (!!a.intl || a.site === 'workbuddy-ai') === intl)
    const count = siteAccounts.length
    const site = el('div', { class: 'tc-site' }, el('strong', { text: t(intl ? 'liveIntl' : 'liveChina') + ' · ' + count }))
    if (count) {
      const checked = siteAccounts.filter(accountCheckedToday).length
      const label = localText('今日已签 ', 'Checked in today ') + checked + '/' + count
      site.append(el('div', { class: 'tc-check-rate' }, taskHint(label), el('progress', { value: checked, max: count, 'aria-label': label })))
    }
    if (!count) site.append(taskHint(localText('无可用账号', 'No eligible accounts')))
    else for (const clock of settings.checkinTimes || []) {
      const current = next && snap.schedule.nextCheckin.clock === clock && taskDay(snap.schedule.nextCheckin.at) === taskDay(snap.now || Date.now())
      site.append(el('div', { class: 'tc-slot' + (current ? ' is-next' : '') }, el('strong', { text: clock }),
        taskHint(intl ? localText('仅签到', 'Check-in only') : localText('签到与奖励', 'Check-in & rewards'))))
    }
    body.append(site)
  }
  return taskPanel(localText('今日定时', 'Today’s schedule'), taskHint(next || localText('北京时间', 'Beijing time')), body)
}

function taskBusy() {
  return !!(state.taskRequest || state.snap.busy || state.taskBatch?.requestId)
}

function failedToday(result, job) {
  const at = result?.at || job?.finishedAt || job?.startedAt
  return result?.ok === false && job?.kind === 'checkin' && at && taskDay(at) === taskDay(state.snap.now || Date.now())
}

function canRetryCheckin(a) {
  if (!personalAccount(a) || a.authPaused || a.routingAutoDisabled || tasksPaused(a) || a.checkinPending) return false
  if (a.checkin?.day === bjToday()) return a.checkin.outcome === 'failed'
  const job = state.snap.job
  return job?.state !== 'running' && job?.results?.some(r => r.accountId === a.id && r.at && !r.partial && failedToday(r, job))
}

function canQuickCheckin(a) {
  return personalAccount(a) && !a.authPaused && !a.routingAutoDisabled && !tasksPaused(a) && !a.checkinPending &&
    (a.checkin?.day !== bjToday() || a.checkin.outcome === 'failed')
}

function canSweepRewards(a) {
  return domesticPersonal(a) && !a.routingAutoDisabled
}

/** @type {TaskLabels} */
const TASK_ACTIONS = {
  all: ['一键执行（签到+任务）', 'Run all (check-in + tasks)'], checkin: ['签到', 'Check in'],
  growth: ['成长接取与领取', 'Accept & claim growth tasks'], accept: ['接取任务', 'Accept task'], claim: ['领取奖励', 'Claim reward'],
  arrival: ['到站领奖', 'Claim arrival'], depart: ['派出旅行', 'Start trip'], open: ['开盒', 'Open box'],
  makeup: ['补签昨日', 'Make up yesterday'], redeem: ['连签兑换', 'Redeem streak'], draw: ['抽奖', 'Draw'],
  gift: ['领取礼包', 'Claim gift'], compensation: ['领取补偿', 'Claim compensation'], campaign: ['活动领奖', 'Claim campaign rewards'],
}
/** @type {Record<string, string>} */
const QUOTE_SECTIONS = { depart: 'travel', open: 'box', makeup: 'streak', redeem: 'streak', draw: 'streak' }

function batchTitle(action) {
  if (Object.hasOwn(TASK_ACTIONS, action)) return localText(...TASK_ACTIONS[action])
  if (action === 'quickCheckin') return localText('快捷补签', 'Check in missing accounts')
  return action === 'retryFailed' ? localText('重签失败项', 'Retry failed check-ins') : localText('补领达标奖励', 'Collect eligible rewards')
}

/**
 * @param {string} action
 * @param {{type:string, action?:string} & ({accountIds:string[]} |
 *   {account:string, section?:string, index?:number, revision?:string, confirmed?:boolean, code?:string, period?:string})} message
 */
function startTaskAction(action, message) {
  if (taskBusy() || panelGate.isHidden()) return
  const accountIds = 'accountIds' in message ? message.accountIds : [message.account]
  if (!accountIds.length) return
  const requestId = ++state.draftSequence
  state.taskConfirm = ''
  state.taskBatch = { action, type: message.type, requestId, accountIds, total: accountIds.length, done: 0, success: 0, failed: 0, reports: [] }
  post({ ...message, requestId, background: true })
  render()
}

/** @param {TaskAccount} a */
function accountCheckinButton(a) {
  const active = state.taskBatch?.requestId && ['quickCheckin', 'retryFailed', 'all'].includes(state.taskBatch.action) && state.taskBatch.accountIds.includes(a.id)
  const ready = canQuickCheckin(a)
  const reason = a.isKey || a.enterprise ? localText('仅个人账号', 'Personal accounts only') :
    a.disabled ? localText('账号已停用', 'Account disabled') : needsLogin(a) || a.routingAutoDisabled ? t('loginRequired') :
    accountCheckedToday(a) ? localText('已签到', 'Checked in') : a.checkinPending ? localText('待核对', 'Pending verification') :
    a.authPaused || tasksPaused(a) ? localText('已暂停', 'Paused') : !ready ? localText('活动不可用', 'Activity unavailable') : ''
  const label = active ? localText('签到中…', 'Checking in…') : accountCheckedToday(a) ? localText('已签到', 'Checked in') :
    [batchTitle('checkin'), reason || (a.checkin?.day === bjToday() && a.checkin.outcome === 'failed' && localText('失败重试', 'Retry'))].filter(Boolean).join(' · ')
  const button = taskButton(label, () => {
    if (ready) startTaskAction('quickCheckin', { type: 'tasks.quickCheckin', accountIds: [a.id] })
  }, !ready || taskBusy() || state.refreshing.has(a.id) || state.removing === a.id)
  button.classList.add('account-checkin')
  button.setAttribute('aria-label', label + ' · ' + a.name)
  button.title = tasksPaused(a) ? taskPauseText(a) : label
  return button
}

function batchButton(action, accounts, single = false) {
  const ids = new Set(accounts.map(a => a.id))
  const batch = state.taskBatch
  const running = batch?.requestId && batch.action === action && batch.accountIds.every(id => ids.has(id))
  const title = single ? localText('重签', 'Retry') : action === 'quickCheckin' && state.tab === 'tasks' ? localText('一键签到', 'Check in all') : batchTitle(action)
  const label = title + (running ? ' ' + batch.done + '/' + batch.total : single ? '' : ' (' + ids.size + ')')
  const button = taskButton(label, () => {
    if (taskBusy() || panelGate.isHidden()) return
    const eligible = action === 'retryFailed' ? canRetryCheckin : action === 'quickCheckin' ? canQuickCheckin : canSweepRewards
    const accountIds = [...new Set(state.snap.accounts.filter(a => ids.has(a.id) && eligible(a)).map(a => a.id))]
    if (!accountIds.length) return
    startTaskAction(action, { type: 'tasks.' + action, accountIds })
  }, taskBusy())
  button.classList.add(single ? 'tc-retry-one' : 'tc-' + action)
  if (single) button.setAttribute('aria-label', label + ' · ' + accounts[0].name)
  if (action === 'sweepEligible') button.title = localText('逐号核对，只领取已达标的成长奖励。',
    'Check each account and collect only earned growth rewards.')
  return button
}

/** @param {TaskStep} step */
function taskResultText(step) {
  /** @type {TaskLabels} */
  const labels = {
    done: ['已完成', 'Completed'], pending: ['结果待核对，请刷新', 'Pending verification. Refresh to check'],
    confirm: ['待单独确认', 'Confirmation required'], failed: ['失败，请刷新核对', 'Failed. Refresh to check'],
    skipped: ['已跳过', 'Skipped'], complete: ['已完成，跳过', 'Already complete'],
    unavailable: ['未达标、受限或未开放', 'Requirements unmet or activity closed'],
    inactive: ['活动未开放', 'Activity closed'], ineligible: ['账号不适用', 'Account ineligible'],
    international: ['国际版仅支持签到', 'International accounts support check-in only'],
    paused: ['已暂停，请查看账号状态', 'Paused. Check account status'], busy: ['正在执行其他任务', 'Another task is running'],
    changed: ['状态变化，请刷新', 'Status changed. Refresh'], read: ['状态读取失败', 'Status check failed'],
    blocked: ['安全限制', 'Security restriction'], claimed: ['签到成功', 'Checked in'],
  }
  const outcome = localText(...(labels[step.reason || ''] || labels[step.state] || labels.skipped))
  if (step.reason === 'international') return outcome
  return [batchTitle(step.action), outcome,
    step.accepted && localText('已接取 ', 'Accepted ') + step.accepted, step.claimed && localText('已领取 ', 'Claimed ') + step.claimed,
    step.prize && displayText(step.prize),
    (step.credit ?? 0) > 0 && '+' + step.credit + ' ' + t('credits'), step.address && localText('请到官方客户端填写收货地址', 'Provide your delivery address in the official app')].filter(Boolean).join(' · ')
}

function batchProgress() {
  const batch = state.taskBatch
  if (!batch) return null
  const { action, done, total, success, failed, accountId, requestId, error } = batch
  const title = batchTitle(action)
  const skipped = done - success - failed
  const confirmations = batch.reports.reduce((n, r) => n + r.results.filter(step => step.state === 'confirm').length, 0)
  const status = batch.busy ? localText('已有任务正在运行，请稍后再试。', 'Another task is running. Try again later.')
    : error ? localText('执行失败，请刷新核对后重试。', 'Failed. Refresh to check the result before retrying.')
    : requestId ? localText('逐号处理中', 'Processing in sequence')
      : total === 0 ? localText('暂无符合条件的账号', 'No eligible accounts')
      : done < total ? localText('回执不完整，请刷新核对。', 'Incomplete report. Refresh to check the result.')
        : failed ? localText('存在失败项或待核对结果，请查看详情。', 'Some tasks failed or need verification. See details below.') : localText('已完成', 'Completed')
  return el('section', { class: 'tc-panel tc-batch', role: failed || error ? 'alert' : 'status' },
    el('div', { class: 'tc-row' }, el('strong', { text: title + ' ' + done + '/' + total }),
      accountId && el('span', { text: routeAccountName(accountId) }),
      el('span', { text: t('liveDone') + ' ' + success + ' · ' + t('liveFailed') + ' ' + failed }),
      skipped > 0 && el('span', { text: (confirmations ? localText('待确认或跳过 ', 'Skipped or awaiting confirmation ') : localText('无需操作 ', 'No action needed ')) + skipped }),
      confirmations > 0 && el('span', { text: confirmations + localText(' 项待单独确认', ' items need confirmation') }),
      el('span', { class: failed || error ? 'account-error' : 'tc-note', text: status })),
    el('progress', { value: done, max: total || 1, 'aria-label': title }),
    el('div', { class: 'tc-list tc-results' }, (batch.reports || []).map(report =>
      el('div', { class: 'tc-result' }, el('strong', { text: routeAccountName(report.accountId) }),
        el('div', { class: 'tc-result-items' }, report.results.map(step =>
          el('span', { class: 'tc-outcome', 'data-state': step.state, text: taskResultText(step) })))))))
}

function batchReply(msg) {
  if (msg.type === 'toast' && state.taskRequest && state.taskRequest.requestId === msg.requestId) {
    if (state.taskRequest.force && !panelGate.isHidden()) showToast(localText('部分状态未更新，请核对账号。', 'Some items did not refresh. Check the account.'), 'error')
    return true
  }
  const batch = state.taskBatch
  if (!batch?.requestId || msg.requestId !== batch.requestId) return false
  if (msg.type === 'tasks.progress') {
    const { done, total, success, failed, accountId } = msg.data || {}
    if (![done, total, success, failed].every(v => Number.isSafeInteger(v) && v >= 0)
      || total > batch.accountIds.length || done > total || done < batch.done || success + failed > done
      || (accountId && !batch.accountIds.includes(accountId))) return true
    if (accountId && done > batch.done && Array.isArray(msg.results)) batch.reports.push({ accountId, results: msg.results })
    Object.assign(batch, { done, total, success, failed, accountId })
  } else if (msg.type === 'toast') {
    if (msg.tone === 'warn' && !batch.done) batch.total = 0
    // The translated per-account results already include the outcome and any delivery notice.
    if (batch.reports.length) return true
  } else if (msg.type === 'error' || (msg.type === 'snapshot' && msg.saved === batch.type)) {
    batch.requestId = null
    batch.error = msg.type === 'error'
    batch.busy = msg.busy === true
  } else return false
  if (state.tab === 'tasks') markPanelDirty(['full'])
  else if (state.tab === 'accounts' && batch.action === 'quickCheckin') markPanelDirty(['accounts'])
  return msg.type !== 'snapshot'
}

function taskQueue(accounts) {
  const job = state.snap.job?.kind === 'checkin' ? state.snap.job : null
  const results = new Map((job?.results || []).map(r => [r.accountId, r]))
  const progress = el('div', { class: 'tc-progress' })
  const failures = el('div', { class: 'tc-list' })
  const retryable = accounts.filter(canRetryCheckin)
  for (const a of accounts) {
    const result = results.get(a.id)
    const status = a.expired ? t('awaitingRenewal') : a.authPaused ? t('authPaused') : tasksPaused(a) ? taskPauseText(a) : checkinText(a)
    progress.append(el('div', { class: 'tc-slot' }, el('strong', { text: a.name }), taskHint(editionName(a)), taskHint(status)))
    const failed = a.checkin?.day === bjToday() ? ['failed', 'blocked'].includes(a.checkin.outcome) : failedToday(result, job)
    if (failed) {
      failures.append(el('div', { class: 'tc-row' }, el('strong', { text: a.name }),
        taskHint(tasksPaused(a) ? taskPauseText(a) : taskErrorText(a.checkin?.day === bjToday() && a.checkin.message || result?.text || status)),
        retryable.includes(a) && batchButton('retryFailed', [a], true)))
    }
  }
  if (!accounts.length) progress.append(taskHint(localText('没有匹配的个人账号', 'No matching personal accounts')))
  const settings = el('div', { class: 'tc-settings' })
  renderSettings(settings, 'checkin')
  return el('div', { class: 'tc-grid tc-queue' }, el('div', { class: 'tc-stack' },
    taskPanel(localText('账号进度', 'Account progress'), accounts.length ? taskHint(localText('今日已签 ', 'Checked in today ') + accounts.filter(accountCheckedToday).length + '/' + accounts.length) : null, progress),
    taskPanel(localText('失败列表', 'Failures'), retryable.length ? batchButton('retryFailed', retryable) : taskHint(bjToday()),
      failures.childElementCount ? failures : taskHint(localText('暂无失败记录', 'No recorded failures')))),
  taskPanel(localText('任务设置', 'Task settings'), null, settings))
}

function taskHistory(view, accounts) {
  if (view === 'records') {
    const job = state.snap.job
    const failed = job?.kind === 'checkin' ? accounts.filter(a => canRetryCheckin(a) && job.results?.some(r => r.accountId === a.id && failedToday(r, job))) : []
    return taskPanel(localText('最近一次执行', 'Latest run'), failed.length ? batchButton('retryFailed', failed) : null,
      job ? renderJobCard(job, failed) : taskHint(localText('暂无执行记录', 'No run recorded')))
  }
  const entries = state.snap.log || []
  const list = el('div', { class: 'tc-list' })
  if (!entries.length) list.append(taskHint(localText('暂无日志', 'No log entries')))
  for (const entry of entries) list.append(el('div', { class: 'tc-row' }, taskHint([fmtTime(entry.at), displayText(entry.accountName)].filter(Boolean).join(' · ')), el('span', { text: displayText(entry.text) })))
  return taskPanel(localText('插件日志', 'Plugin log'), taskHint(String(entries.length)), list)
}

/**
 * @param {TaskRow} row @param {string} section @param {RewardSection} data
 * @param {RewardItem} item @param {number} index @param {'picker'|'card'} placement
 */
function rewardChoice(row, section, data, item, index, placement) {
  const action = item.action
  if (!action || !Object.hasOwn(TASK_ACTIONS, action)) return null
  const quote = Object.hasOwn(QUOTE_SECTIONS, action)
  const key = JSON.stringify([placement, row.id, section, data.revision, index, action])
  const confirm = quote && state.taskConfirm === key
  const tripPending = ['open', 'depart'].includes(action) && row.sections?.travel?.pending?.length
  const stale = !data.revision || !!(data.blocked || data.stopped || item.pending || item.disabled || tripPending)
  const running = state.taskBatch?.requestId && state.taskBatch.action === action && state.taskBatch.accountIds.includes(row.id)
  /** @type {Record<string,string>} */
  const details = {
    depart: localText('派往 ', 'Travel to ') + item.name,
    open: localText('开一次，消耗 ', 'Open one for ') + item.cost + localText(' 能量', ' energy'),
    makeup: item.name + localText(' · 消耗 1 张补签卡', ' · Use one make-up card'),
    redeem: item.days + localText(' 天档 · 使用连签券', '-day tier · Use streak vouchers') + (item.voucherCost != null ? ' × ' + item.voucherCost : ''),
    draw: localText('抽一次，消耗 1 次机会', 'Draw once for one chance'),
  }
  const label = running ? localText('执行中…', 'Running…') : stale ? localText('请先刷新', 'Refresh first') :
    confirm ? localText('确认执行', 'Confirm') : batchTitle(action)
  const button = taskButton(label, event => {
    if (taskBusy() || stale || panelGate.isHidden() || event?.detail > 1) return
    if (quote && (!confirm || state.taskConfirm !== key)) { state.taskConfirm = key; render(); return }
    startTaskAction(action, { type: 'tasks.reward', account: row.id, section, action, index, revision: data.revision, confirmed: confirm })
  }, taskBusy() || stale, confirm)
  button.setAttribute('aria-label', [label, row.name, details[action] || item.name || batchTitle(action)].join(' · '))
  button.classList.add(confirm ? 'tc-confirm' : 'tc-item-action')
  return el('div', { class: 'tc-batch-buttons tc-choice' }, quote && taskHint(details[action]), button,
    confirm && taskButton(t('cancel'), () => { state.taskConfirm = ''; render() }))
}

/** @param {TaskAccount[]} accounts @param {TaskRow[]} taskRows */
function taskPicker(accounts, taskRows) {
  const action = state.taskPicker, section = QUOTE_SECTIONS[action]
  if (!section) return null
  const list = el('div', { class: 'tc-list' })
  const rows = new Map(taskRows.map(row => [row.id, row]))
  for (const account of accounts) {
    const row = rows.get(account.id), data = row?.sections?.[section]
    const choices = el('div', { class: 'tc-choices' })
    if (!state.taskRequest && row && data && !data.blocked) data.items?.forEach((item, i) => {
      if (item.action === action) choices.append(rewardChoice(row, section, data, item, i, 'picker'))
    })
    if (!choices.childElementCount) {
      /** @type {TaskLabels} */
      const unavailable = {
        depart: ['未空闲、次数用尽或没有可选目的地', 'Trip active, limit reached or no destinations'],
        open: ['需旅程空闲，且费用、能量和开盒次数均符合要求', 'Requires an idle trip, known cost, energy and remaining openings'],
        makeup: ['无需补签或无可用补签卡', 'Already covered or no make-up card'],
        redeem: ['暂无可兑换档位', 'No eligible tiers'], draw: ['抽奖未开放或机会不足', 'Lottery closed or no chances left'],
      }
      choices.append(taskHint(state.taskRequest ? t('tasksBusy') : data?.error || data?.blocked ? localText('读取失败，请刷新', 'Check failed. Refresh') :
        data?.pending?.some(p => p.action === action) ? localText('结果待核对', 'Pending verification') : localText(...unavailable[action])))
    }
    list.append(el('div', { class: 'tc-row' }, el('strong', { text: account.name }), choices))
  }
  return el('div', { class: 'tc-picker' }, el('div', { class: 'tc-row' }, el('strong', { text: batchTitle(action) }),
    taskButton(localText('收起', 'Close'), () => { state.taskPicker = state.taskConfirm = ''; render() })), list)
}

/** @param {TaskAccount[]} accounts @param {{busy:boolean, tasks?:{accounts?:TaskRow[]}}|null} snap */
function taskControls(accounts, snap) {
  const pending = accounts.filter(canQuickCheckin), domestic = accounts.filter(canSweepRewards)
  const checkin = pending.length ? batchButton('quickCheckin', pending) : taskButton(
    localText('一键签到', 'Check in all') + ' · ' + (accounts.length && accounts.every(accountCheckedToday) ? localText('已签到', 'Checked in') : localText('暂无可签', 'None eligible')), () => {}, true)
  /** @param {string} action */
  const run = action => {
    const all = action === 'all', section = QUOTE_SECTIONS[action]
    const active = state.taskBatch?.requestId && state.taskBatch.action === action || (section && state.taskRequest && state.taskPicker === action)
    const available = domestic.length || (all && pending.length)
    const title = batchTitle(action) + (active ? localText(' · 执行中…', ' · Running…') : '')
    const button = taskButton(title, () => {
      if (taskBusy() || !available || panelGate.isHidden()) return
      state.taskConfirm = ''
      state.taskPicker = section ? action : ''
      if (section) {
        requestTasks(domestic, section, true)
        render()
      } else {
        const targets = all ? accounts : domestic
        startTaskAction(action, { type: 'tasks.execute', action, accountIds: targets.map(a => a.id) })
      }
    }, taskBusy() || !available, all)
    button.setAttribute('data-task', action)
    if (section) button.setAttribute('aria-expanded', String(state.taskPicker === action))
    if (!available) button.title = localText('没有符合条件的账号', 'No eligible accounts')
    return button
  }
  /** @param {string} caption @param {string[]} actions */
  const actionRow = (caption, actions) => el('div', { class: 'tc-run-row' }, taskHint(caption), el('div', { class: 'tc-batch-buttons' }, actions.map(run)))
  return el('section', { class: 'tc-controls card' },
    el('div', { class: 'tc-main-actions' }, el('div', { class: 'tc-batch-buttons' }, checkin, run('all')),
      taskHint(snap?.busy ? localText('其他任务执行中', 'Another task is running') : state.taskRequest ? t('tasksBusy') :
        localText('当前列表 ', 'In this list ') + accounts.length + localText(' 个账号，国内可执行 ', ' accounts · China eligible ') + domestic.length)),
    actionRow(localText('按项执行', 'Run separately'), ['growth', 'arrival', 'gift', 'compensation', 'campaign']),
    actionRow(localText('逐项确认', 'Confirm separately'), Object.keys(QUOTE_SECTIONS)),
    taskHint(localText('一键执行会签到、接取成长任务并领取已达标奖励。派出旅行和消耗类操作需逐号选择并确认。',
      'Run all checks in, accepts growth tasks and collects earned rewards. Confirm trips and spending separately for each account.')),
    taskPicker(domestic, snap?.tasks?.accounts || []))
}

function renderTaskCenter(panel) {
  const eligible = state.snap.accounts.filter(personalAccount)
  const searchLabel = localText('查找账号', 'Find account')
  const search = el('input', { class: 'input task-search', id: 'task-query', type: 'search', placeholder: searchLabel, 'aria-label': searchLabel, value: state.taskQuery })
  const site = el('select', { class: 'input task-site', id: 'task-site', 'aria-label': localText('选择站点', 'Filter sites') })
  for (const id of ['', 'workbuddy', 'workbuddy-ai']) site.append(el('option', { value: id, selected: state.taskSite === id,
    text: id ? routeSiteName(id) : localText('全部站点', 'All sites') }))
  site.addEventListener('change', () => { state.taskSite = site.value; state.taskConfirm = state.taskPicker = ''; update() })
  const nav = el('div', { class: 'tc-tabs' })
  const controls = el('div'), content = el('div'), categories = el('div', { class: 'tc-grid' })
  function update() {
    const q = (state.taskQuery || '').trim().toLowerCase()
    const accounts = eligible.filter(a => (!state.taskSite || state.taskSite === a.site) && [a.name, a.siteName, editionName(a)].join(' ').toLowerCase().includes(q))
    content.replaceChildren(state.taskView === 'queue' ? taskQueue(accounts) : taskHistory(state.taskView, accounts))
    controls.replaceChildren(taskControls(accounts, state.snap))
    renderTasks(categories, accounts)
  }
  for (const [key, zh, en] of [['queue', '队列', 'Queue'], ['records', '执行记录', 'Runs'], ['log', '日志', 'Log']]) {
    const button = taskButton(localText(zh, en), () => { state.taskView = key; render() })
    button.setAttribute('aria-pressed', String(state.taskView === key))
    nav.append(button)
  }
  search.addEventListener('input', () => { state.taskQuery = search.value; state.taskConfirm = state.taskPicker = ''; update() })
  update()
  const empty = !eligible.length && el('div', { class: 'card section-head' },
    taskHint(localText('个人账号支持每日签到。企业账号和密钥账号不参与个人任务。',
      'Daily check-in is available to personal accounts. Enterprise and key accounts are ineligible.')),
    taskButton(localText('前往账号页', 'Go to accounts'), () => switchTab('accounts')))
  panel.replaceChildren(el('div', { class: 'tc-stack' }, empty,
    el('div', { class: 'tc-tools' }, nav, eligible.length ? site : null, eligible.length ? search : null),
    controls, batchProgress(), taskSchedule(eligible), content, categories))
}

function renderCheckin(accounts) {
  const rows = el('div', { class: 'tc-list' })
  if (!accounts.length) rows.append(taskHint(localText('没有匹配的个人账号', 'No matching personal accounts')))
  for (const a of accounts) {
    const checked = accountCheckedToday(a)
    const at = checked && Number(a.checkin.at)
    const time = at && Number.isFinite(at) && Math.abs(at) < 8e15 ? new Date(at + 8 * 3600000).toISOString().slice(11, 16) : ''
    const suffix = !time ? '' : (a.checkin.outcome === 'done' ? localText(' · 确认于 ', ' · confirmed at ') : ' ') + time
    const status = checked ? localText('已签到', 'Checked in') + suffix : tasksPaused(a) ? taskPauseText(a) : checkinText(a)
    rows.append(el('div', { class: 'tc-row' }, el('div', {}, el('strong', { text: a.name }),
      taskHint([editionName(a), status, a.authPaused && t('authPaused')].filter(Boolean).join(' · ')))))
  }
  return taskPanel(localText('签到', 'Check-in'), null, rows, 'tc-checkin')
}
// ---- render: provider ------------------------------------------------------

// Provider registration, installation and saved catalogue data do not establish
// a browser session. Only a current account in this edition can do that.
function providerStatus(site, p) {
  const authorized = state.snap.accounts.filter(a => a.site === site && !a.isKey && !needsLogin(a))
  const signedIn = authorized.some(a => !a.expired)
  const linked = signedIn && p.hasAccounts === true && p.placeholder !== 'login'
  const failed = p.catalogStale || (!p.catalogPartial && p.catalogError) || p.placeholder === 'error'
  const cached = !!(p.available?.length || p.media?.length) && (!linked || !!failed)
  const status = (key, cls, count = 0) => ({ text: t(key), cls, signedIn, linked, cached, count })
  if (!p.enabled) return status('providerOff', '')
  if (!signedIn) return authorized.length ? status('awaitingRenewal', 'warning') : status('providerPlaceholderLogin', 'info')
  if (!p.registered) return p.relayConflict ? status('providerPortBusy', 'warning') : status('providerFailed', 'danger')
  if (cached) return status('providerCatalogStale', 'warning')
  if (!linked) return status('providerWaiting', 'info')
  if (failed) return status('providerPlaceholderError', 'danger')
  if (!p.available?.length) return status('providerWaiting', 'info')
  if (p.placeholder || !(p.models > 0)) return status('providerPlaceholderNone', 'warning')
  return status('providerRegistered', 'success', Number(p.models))
}

function needsRelayConfirm(snap) {
  if (snap && snap.relay && snap.relay.blocked) return true
  const providers = (snap && snap.providers) || {}
  return Object.keys(providers).some((k) => providers[k].enabled && providers[k].relayConflict)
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
  // A partial refresh must not drop saved IDs that are temporarily absent.
  const sel = new Set(Array.isArray(p.selected) ? p.selected : all)
  if (sel.has(id)) sel.delete(id)
  else sel.add(id)
  state.savingModels = true
  post({ type: 'models.save', site: siteId, ids: [...sel] })
  render()
}

function modelPill(siteId, p, m, sel) {
  const on = sel.has(m.id)
  const kids = []
  if (on) kids.push(el('span', { class: 'mp-check', 'aria-hidden': 'true' }, icon('check', 12)))
  kids.push(el('span', { class: 'mp-name' }, el('span', { class: 'mp-title', text: m.title || m.name || m.id }),
    el('span', { class: 'mp-id', text: m.id })))
  if (m.sub) kids.push(el('span', { class: 'mp-sub', text: m.sub }))
  const tags = Array.isArray(m.tags) ? m.tags : []
  if (tags.indexOf('new') >= 0) kids.push(el('span', { class: 'mp-tag new', text: t('modelTagNew') }))
  if (m.free) kids.push(el('span', { class: 'mp-rate free', text: t('modelFree') }))
  else if (typeof m.rate === 'number') kids.push(el('span', { class: 'mp-rate', text: fmtRate(m.rate) }))
  if (tags.indexOf('promo') >= 0) kids.push(el('span', { class: 'mp-tag promo', text: t('modelTagPromo') }))
  if (m.contextWindow > 0) kids.push(el('span', { class: 'mp-ctx', text: fmtCtx(m.contextWindow) }))
  if (m.supportsToolCall === true) kids.push(el('span', { class: 'mp-tag', text: t('modelTools') }))
  if (m.supportsReasoning === true) kids.push(el('span', { class: 'mp-tag', text: t('modelReasoning') }))
  if (m.images === true || m.supportsImages === true) kids.push(el('span', { class: 'mp-tag', text: t('modelTakesImages') }))
  if (Array.isArray(m.efforts) && m.efforts.length) kids.push(el('span', { class: 'mp-tag', text: t('modelEfforts', { n: m.efforts.length }) }))
  if (m.custom) kids.push(el('span', { class: 'mp-tag', text: t('modelCustom') }))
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
  if (Array.isArray(m.efforts) && m.efforts.length) tip.push(t('providerEfforts') + ': ' + m.efforts.join(', ') + (m.defaultEffort ? ' · default ' + m.defaultEffort : ''))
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
    wrap.append(el('div', { class: 'mp-group' }, el('div', { class: 'mp-dev', text: devLabel(dev) + ' · ' + list.length }), pills))
  }
  return wrap
}

function renderModelPicker(siteId, p) {
  const models = p.available || []
  const sel = modelSelSet(p)
  const picked = sel.size
  const total = models.length
  const filter = state.modelFilter[siteId] || 'all'
  const wrap = el('div', { class: 'mp' })
  wrap.append(
    el(
      'div',
      { class: 'mp-head' },
      el('strong', { text: t('modelPickTitle') }),
      el('span', { class: 'mp-count', text: picked ? t('modelCount', { n: picked, total: total }) : t('modelCountNone') }),
    ),
    el('p', { class: 'hint mp-hint' + (picked ? ' mp-explanation' : ''), text: picked ? t('modelPickHint') : t('modelNonePicked') }),
  )
  const input = el('input', {
    class: 'mp-search-input',
    id: 'mp-search-' + siteId,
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
  const controls = el('div', { class: 'mp-controls', id: 'mp-controls-' + siteId })
  const toggle = el('button', { class: 'btn mp-toggle', type: 'button', 'aria-controls': controls.id,
    'aria-label': localText('查找与批量操作', 'Filters and bulk actions'), 'data-active': String(filter !== 'all') }, icon('filter', 15))
  const expand = open => {
    toggle.setAttribute('aria-expanded', String(open))
    controls.classList.toggle('open', open)
  }
  expand(!!state.modelActions[siteId])
  toggle.addEventListener('click', () => { state.modelActions[siteId] = !state.modelActions[siteId]; expand(state.modelActions[siteId]) })
  wrap.append(el('div', { class: 'mp-search-tools' }, el('div', { class: 'mp-search' }, icon('search', 15), input, clearBtn), toggle))
  const filters = el('div', { class: 'mp-filters', role: 'group', 'aria-label': localText('查找模型', 'Filter models') })
  for (const [id, key] of [['all', 'modelFilterAll'], ['selected', 'modelFilterSelected'], ['newest', 'modelFilterNewest'], ['free', 'modelFilterFree']]) {
    filters.append(
      el(
        'button',
        {
          class: 'mp-tab' + (filter === id ? ' active' : ''),
          type: 'button',
          'aria-pressed': String(filter === id),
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
  controls.append(filters)
  controls.append(
    el(
      'div',
      { class: 'mp-actions' },
      el('button', {
        class: 'btn small',
        type: 'button',
        disabled: state.savingModels || p.selected == null,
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
  wrap.append(controls, listHost)
  paintList()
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
  const scroll = host.querySelector('.mp-list')?.scrollTop || 0
  const buttons = Array.from(host.querySelectorAll('button'))
  const index = buttons.indexOf(document.activeElement)
  host.replaceChildren(renderModelPicker(siteId, p))
  if (scroll) host.querySelector('.mp-list').scrollTop = scroll
  if (index >= 0) host.querySelectorAll('button')[index]?.focus({ preventScroll: true })
}

const ROUTE_LABELS = {
  smart: ['智能', 'Smart', '新对话优先分给空闲账号，续轮优先沿用原账号', 'Prefer less busy accounts for new chats and keep follow-ups on the same account'],
  order: ['顺序', 'Order', '按顺序依次使用，不可用换下一个', 'Try accounts in order, skip unavailable ones'],
  drain: ['用完再换', 'Drain', '持续使用当前账号，恢复的前者不抢回', 'Stay until unavailable; no switch back on recovery'],
  'pace-drain': ['均衡用完', 'Pace drain', '按余额/距到期小时选中后持续使用', 'Select by credit per remaining hour, then stay'],
  rotate: ['轮询', 'Rotate', '每个新轮次轮流，同轮工具结果保持', 'Round robin each new turn; keep tool results together'],
  usage: ['余量最多', 'Usage', '已知剩余额度最多优先', 'Most known remaining credit first'],
  pace: ['均衡', 'Pace', '余额/距最近积分到期小时优先', 'Most credit per hour until credit expiry'],
  weight: ['权重', 'Weight', '1–1000 平滑加权轮询', 'Smooth weighted round robin, weights 1–1000'],
  fast: ['最快', 'Fast', '近期真实流式首字节/输出速度，定期探索未知账号', 'Recent real stream latency/output speed; explore unknowns'],
  cheap: ['最便宜', 'Cheap', '目录倍率最低优先，未知最后', 'Lowest catalogue rate first; unknown last'],
  expiring: ['免费将到期', 'Expiring', '免费促销最早到期，再付费智能', 'Free promotion expiring first, then paid smart'],
  'free-cheap': ['免费再低价', 'Free cheap', '免费优先，再按目录倍率', 'Free first, then catalogue rate'],
  fit: ['刚好装下', 'Fit', '目录上下文窗口能装下请求的最小值', 'Smallest catalogue context window that fits the request'],
  free: ['免费优先', 'Free', '仅以目录免费标记或促销判断', 'Catalogue free flags or live promotions only'],
  manual: ['手动', 'Manual', '只使用该版本手动指定账号', 'Only use the selected account for each build'],
}

const DEFAULT_ROUTE_ORDER = ['model_fallback', 'realm_fallback']
const DEFAULT_SLOW_MODE = { enabled: false, preferExpiring: false, maxConcurrent: 1 }
const ROUTE_RULE_LIMIT = 100
const ROUTE_TARGET_LIMIT = 8
const FIXED_ROUTE_STAGES = {
  alias: ['模型名称与前缀', 'Model and prefix'], unified: ['站点模型目录', 'Site catalogue'],
  hard_gate: ['授权与模型许可', 'Account and model permissions'], pinned: ['手选账号与会话归属', 'Manual selection and session affinity'],
  restriction: ['账号限制与冷却', 'Restrictions and cooldown'], credit: ['积分与模型额度预留', 'Credit and quota reserves'],
  account: ['账号调度', 'Account selection'],
}

function clearRoutePreview() {
  const preview = state.routePreview
  preview.requestId = null
  preview.result = null
  preview.error = false
  if (!panelGate.isHidden()) document.getElementById('route-result')?.replaceChildren()
}

function changeRouting() {
  state.routingDirty = true
  clearRoutePreview()
  const indicator = document.getElementById('route-unsaved')
  if (indicator) indicator.hidden = false
  clearRoutingError()
}

// Keep a sparse draft. Account toggles, login changes and unedited options come from the latest snapshot.
function routingValues() {
  const current = state.snap.settings?.routing || {}
  const draft = state.routingDraft ||= { accounts: {}, manual: {} }
  const order = draft.order || current.order || DEFAULT_ROUTE_ORDER
  const local = draft.localOrder === undefined ? current.keyOrders?.local : draft.localOrder
  const rows = draft.rows || Object.entries(current.modelFallbacks || {}).map(([model, targets]) =>
    ({ model, targets: Array.isArray(targets) ? targets.join(', ') : '' }))
  return { mode: draft.mode || current.mode || 'smart', manual: { ...current.manual, ...draft.manual },
    slowMode: { ...DEFAULT_SLOW_MODE, ...current.slowMode, ...draft.slowMode },
    order, local, rows, realmFallback: draft.realmFallback ?? current.realmFallback ?? false }
}

// Mirror wbRouteConcreteModel / wbChatModelLike. Only the host can check for stored secrets.
function routeModelError(id) {
  if (!/^[a-z0-9][a-z0-9._+@/-]{0,149}$/i.test(id)) return localText(
    '模型 ID 须为 1–150 位，以英文字母或数字开头，其余可含 . _ + @ / -。请去掉站点前缀。',
    'Use 1–150 characters without a site prefix. Start with a letter or digit and use only A–Z, a–z, 0–9 or . _ + @ / -.')
  if (/^(?:auto(?:-chat)?|(?:deep|balanced|fast|primary|default)-model|constructor|prototype|lite|wb-lite|quick-answer)$/i.test(id) ||
    /^(?:codewise-|completion-|default-)|-(?:image-alpha(?:-edit)?|taco-completion)$/i.test(id) ||
    ['workbuddy-login', 'workbuddy-no-model', 'workbuddy-catalog-error'].includes(id)) {
    return localText('请使用具体聊天模型 ID。自动别名、保留名和占位符不能用于回退。',
      'Use a concrete chat model ID. Aliases, reserved names and placeholders cannot be used for fallback.')
  }
  if (/^(?:workbuddy-tts$|workbuddy-transcribe$|bge-|hy-image-3\.5$|hunyuan-image|kling-video|minimax-video|video-|image-)/i.test(id)) {
    return localText('回退只支持聊天模型。请移除图片、视频、语音或嵌入模型。',
      'Fallback requires chat models. Remove image, video, audio or embedding models.')
  }
  return ''
}

function clearRoutingError() {
  if (!state.routingError) return
  document.getElementById(state.routingError)?.removeAttribute('aria-invalid')
  const note = document.getElementById('route-validation')
  if (note) note.textContent = ''
  state.routingError = ''
}

function validRoutingMode({ mode, manual }) {
  return mode !== 'manual' || state.snap.accounts.some(a => manual[a.site] === a.id && hasCurrentAccess(a) && a.chatAuthorized !== false && accountRoutingEnabled(a))
}

function readRouting() {
  clearRoutingError()
  const { mode, manual, slowMode, order, local, rows, realmFallback } = routingValues()
  const invalid = (message, field) => {
    state.routingError = field
    const input = document.getElementById(field)
    input?.setAttribute('aria-invalid', 'true')
    const note = document.getElementById('route-validation')
    if (note && input?.getAttribute('aria-describedby') === note.id) note.textContent = message
    else showToast(message, 'error')
    input?.focus()
    return null
  }
  if (state.togglingRouting.size) return invalid(localText('请等待账号开关保存完成。', 'Wait for account changes to finish.'), 'mode-' + mode)
  if (!validRoutingMode({ mode, manual })) return invalid(localText('请先手动选择可用账号。', 'Select an available account first.'), 'mode-manual')
  slowMode.maxConcurrent = Number(slowMode.maxConcurrent)
  if (!Number.isInteger(slowMode.maxConcurrent) || slowMode.maxConcurrent < 1 || slowMode.maxConcurrent > 100) {
    return invalid(localText('单账号并发上限须为 1–100 的整数', 'Enter a whole number from 1 to 100.'), 'route-max')
  }
  if (rows.length > ROUTE_RULE_LIMIT) return invalid(localText('最多可配置 100 条模型回退规则。', 'Use at most 100 fallback rules.'), 'route-source-100')
  const modelFallbacks = Object.create(null), sources = new Set()
  for (const [index, row] of rows.entries()) {
    const model = row.model.trim(), targets = row.targets.split(/[,，]/).map(s => s.trim())
    const key = model.toLowerCase(), rule = localText('第 ' + (index + 1) + ' 条规则', 'Rule ' + (index + 1)) + ' · '
    const sourceError = routeModelError(model)
    if (sourceError) return invalid(rule + localText('原模型', 'Source') + ' · ' + sourceError, 'route-source-' + index)
    if (sources.has(key)) return invalid(rule + localText('原模型重复，模型名不区分大小写。',
      'Duplicate source model. Names are case-insensitive.'), 'route-source-' + index)
    sources.add(key)
    if (targets.length > ROUTE_TARGET_LIMIT) return invalid(rule + localText('每条规则最多填写 8 个备选模型。',
      'Use at most 8 fallback models per rule.'), 'route-targets-' + index)
    const seen = new Set([key]), ordered = []
    for (const [i, id] of targets.entries()) {
      const error = routeModelError(id)
      if (error) return invalid(rule + localText('备选 ', 'Target ') + (i + 1) + ' · ' + error, 'route-targets-' + index)
      const name = id.toLowerCase()
      if (seen.has(name)) continue
      seen.add(name)
      ordered.push(id)
    }
    if (!ordered.length) return invalid(rule + localText('请至少填写一个与原模型不同的备选模型。',
      'Enter at least one fallback different from the source model.'), 'route-targets-' + index)
    modelFallbacks[model] = ordered
  }
  const accounts = { ...state.snap.settings?.routing?.accounts }
  for (const account of state.snap.accounts) {
    const id = account.id, edits = state.routingDraft.accounts[id]
    if (!edits && !accounts[id] && accountRoutingEnabled(account)) continue
    accounts[id] = { ...accounts[id], ...edits, enabled: accountRoutingEnabled(account) }
  }
  return { mode, accounts, manual, slowMode, order, keyOrders: local ? { local } : {}, modelFallbacks, realmFallback }
}

function routeActions() {
  const canSave = !state.togglingRouting.size && !state.draftRequests['routing.save'] && validRoutingMode(routingValues())
  const save = () => {
    if (!canSave || state.togglingRouting.size || state.draftRequests['routing.save']) return
    const routing = readRouting()
    if (!routing) return
    postDraft({ type: 'routing.save', routing }, JSON.stringify(state.routingDraft))
    render()
  }
  const reset = () => {
    state.routingDraft = { mode: 'smart', accounts: {}, manual: { workbuddy: '', 'workbuddy-ai': '' },
      slowMode: { ...DEFAULT_SLOW_MODE }, order: DEFAULT_ROUTE_ORDER, localOrder: null, rows: [], realmFallback: false }
    for (const a of state.snap.accounts) state.routingDraft.accounts[a.id] = { order: 0, weight: 1 }
    changeRouting()
    render()
  }
  return el('div', { class: 'btn-row' },
    el('button', { class: 'btn primary route-save', type: 'button', disabled: !canSave, text: localText('保存路由策略', 'Save routing'), on: { click: save } }),
    el('button', { class: 'btn ghost route-reset', type: 'button', text: t('resetDefaults'), on: { click: reset } }))
}

function routeSwitch(id, label, checked, update) {
  return el('div', { class: 'route-line' }, el('strong', { text: label }),
    el('button', { id, type: 'button', role: 'switch', class: 'switch', 'aria-label': label, 'aria-checked': String(checked),
      on: { click: () => { update(!checked); changeRouting(); render() } } }))
}

function slowModeCard(slow) {
  const update = (key, value) => {
    const changes = state.routingDraft.slowMode ||= {}
    changes[key] = value
  }
  const max = el('input', { class: 'input', id: 'route-max', type: 'number', min: 1, max: 100, step: 1, value: slow.maxConcurrent,
    disabled: !slow.enabled })
  max.addEventListener('input', () => { update('maxConcurrent', max.value); changeRouting() })
  return el('section', { class: 'card routing-card' },
    routeSwitch('route-slow', localText('慢速模式', 'Slow mode'), slow.enabled, enabled => {
      update('enabled', enabled)
      if (!enabled && max.validity?.valid === false) update('maxConcurrent', DEFAULT_SLOW_MODE.maxConcurrent)
    }),
    el('p', { class: 'hint', text: localText('每个站点独立使用一个可用账号。达到并发上限时在本站排队，其他站点不受影响。',
      'Each site uses one available account. Requests above the cap wait in that site’s queue.') }),
    el('label', { class: 'route-line' }, localText('单账号并发上限（1–100）', 'Per-account concurrency (1–100)'), max),
    routeSwitch('route-expiring', localText('临期账号优先', 'Prefer expiring credits'), slow.preferExpiring, value => update('preferExpiring', value)),
    el('p', { class: 'hint', text: localText('仅在慢速模式首次选号或重新选号时，优先使用积分最早到期的账号。',
      'Applies when slow mode picks an account for the first time or needs a new one.') }))
}

function routeStageName(id) {
  if (Object.hasOwn(FIXED_ROUTE_STAGES, id)) return localText(...FIXED_ROUTE_STAGES[id])
  return id === 'realm_fallback' ? localText('站点回退', 'Site fallback') : localText('模型回退', 'Model fallback')
}

function routeOrderRow(order, local) {
  const scope = local ? localText('本机 Key 顺序', 'Local key order') : localText('全局顺序', 'Global order')
  const swap = () => {
    state.routingDraft[local ? 'localOrder' : 'order'] = [...order].reverse()
    changeRouting()
    render()
  }
  const list = el('div', { class: 'route-order', role: 'group', 'aria-label': scope })
  const first = order[0]
  for (const id of order) {
    const label = routeStageName(id)
    const item = el('button', { type: 'button', class: 'btn small route-stage', draggable: 'true',
      id: 'route-' + (local ? 'local-' : 'global-') + id, 'data-stage': id,
      'aria-label': scope + ' · ' + label + ' · ' + (id === first ? localText('下移', 'Move down') : localText('上移', 'Move up')),
      on: { click: swap,
        dragstart: e => e.dataTransfer.setData('text/plain', scope + id), dragover: e => e.preventDefault(),
        drop: e => {
          e.preventDefault()
          if (e.dataTransfer.getData('text/plain') === scope + order.find(other => other !== id)) swap()
        } } }, el('span', { text: (id === first ? '1 ' : '2 ') + label }), icon(id === first ? 'chevronDown' : 'chevronUp', 14))
    list.append(item)
  }
  return list
}

function routeOrderCard({ order, local, realmFallback }) {
  const draft = state.routingDraft
  return el('section', { class: 'card routing-card' },
    el('h2', { class: 'section-title', text: localText('调度顺序', 'Dispatch order') }),
    el('strong', { text: localText('固定阶段', 'Fixed stages') }),
    el('div', { class: 'route-locked' }, icon('shield', 14),
      el('span', { text: Object.keys(FIXED_ROUTE_STAGES).map(routeStageName).join(' → ') })),
    el('div', { class: 'route-line' }, el('strong', { text: localText('全局顺序', 'Global order') }),
      el('span', { class: 'hint', text: localText('点击箭头或拖动调整', 'Click or drag to reorder') })),
    routeOrderRow(order, false),
    routeSwitch('route-override', localText('覆盖本机 Key 的顺序', 'Override order for local key'), !!local,
      enabled => { draft.localOrder = enabled ? [...order] : null }),
    local && routeOrderRow(local, true),
    el('p', { class: 'hint', text: localText('仅覆盖已通过本机访问密钥验证的请求。其余请求沿用全局顺序。',
      'Only requests authenticated with the local access key use this override. Others follow the global order.') }),
    routeSwitch('route-realm', localText('允许跨站点回退', 'Allow cross-site fallback'), realmFallback, value => { draft.realmFallback = value }),
    el('p', { class: 'hint', text: localText('仅在派发前尝试另一站点的已授权免费模型。指定站点、手选账号或已有会话归属时不跨站。',
      'Only authorized free models qualify before dispatch. Explicit sites, manual accounts and existing sessions stay on their site.') }))
}

function routeModelCard(rows) {
  const replaceRows = next => {
    state.routingDraft.rows = next
    changeRouting()
    render()
  }
  const add = () => {
    if (rows.length >= ROUTE_RULE_LIMIT) return
    replaceRows([...rows, { model: '', targets: '' }])
    document.getElementById('route-source-' + rows.length)?.focus()
  }
  const card = el('section', { class: 'card routing-card' },
    el('div', { class: 'section-head' }, el('h2', { class: 'section-title' }, localText('备选模型', 'Fallback models'),
      el('span', { class: 'hint', text: rows.length + '/' + ROUTE_RULE_LIMIT })),
    el('button', { class: 'btn small route-add', type: 'button', disabled: rows.length >= ROUTE_RULE_LIMIT,
      text: localText('添加规则', 'Add rule'), on: { click: add } })),
    el('p', { class: 'hint', text: localText('每条规则按顺序填写 1–8 个聊天模型 ID，用逗号分隔。回退仅使用已授权且确认免费的模型。',
      'Enter 1–8 chat model IDs per rule in priority order, separated by commas. Fallback requires authorized, verified free models.') }),
    el('div', { id: 'route-validation', class: 'account-error', role: 'alert' }))
  const rules = el('div', { class: 'route-rules' })
  for (const [index, row] of rows.entries()) {
    const field = (key, label) => {
      const input = el('input', { class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false',
        list: key === 'model' ? 'route-models' : null, id: 'route-' + (key === 'model' ? 'source' : key) + '-' + index,
        value: row[key], placeholder: label, 'aria-label': label + ' ' + (index + 1), 'aria-describedby': 'route-validation' })
      input.addEventListener('input', () => {
        row[key] = input.value
        state.routingDraft.rows = rows
        changeRouting()
      })
      return input
    }
    rules.append(el('div', { class: 'route-rule' }, field('model', localText('原模型', 'Source model')),
      field('targets', localText('第一备选, 第二备选', 'First, second')),
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': localText('删除规则 ', 'Remove rule ') + (index + 1),
        on: { click: () => replaceRows(rows.filter(r => r !== row)) } }, icon('x', 14))))
  }
  if (rows.length) card.append(rules)
  return card
}

function routeSiteName(site) {
  return site === 'workbuddy' ? t('liveChina') : site === 'workbuddy-ai' ? t('liveIntl') : '—'
}

function routeAccountName(id) {
  return state.snap.accounts.find(a => a.id === id)?.name || '—'
}

function routeOverview() {
  const center = state.snap.routingCenter || {}
  const stats = el('div', { class: 'route-stats' })
  const number = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : '—'
  for (const [key, label] of [['requests', t('liveKpiTotal')], ['successes', t('liveDone')], ['failures', t('liveFailed')],
    ['modelFallbacks', routeStageName('model_fallback')], ['realmFallbacks', routeStageName('realm_fallback')],
    ['queued', localText('进入队列', 'Queued')]]) {
    stats.append(el('div', { class: 'route-stat' }, el('span', { text: label }), el('b', { text: number(center.stats24h?.[key]) })))
  }
  const channels = el('div', { class: 'route-channels' })
  for (const channel of center.channels || []) {
    if (!['workbuddy', 'workbuddy-ai'].includes(channel.site)) continue
    const { site, active, waiting, accountId } = channel
    const status = waiting > 0 ? localText('排队中', 'Queued') : active > 0 ? localText('忙碌', 'Busy')
      : active === 0 && waiting === 0 ? localText('空闲', 'Idle') : '—'
    channels.append(el('div', { class: 'route-channel' },
      el('strong', { text: routeSiteName(site) }), el('span', { class: 'badge ' + (waiting > 0 ? 'warning' : active > 0 ? 'info' : 'success'), text: status }),
      accountId && el('span', { text: routeAccountName(accountId) }),
      el('span', { class: 'route-counts', text: t('liveKpiRunning') + ' ' + number(active) + ' · ' + localText('等待 ', 'Waiting ') + number(waiting) })))
  }
  if (!channels.childElementCount) channels.append(el('p', { class: 'hint', text: localText('暂无站点队列数据', 'No site queue data yet') }))
  return el('section', { class: 'card routing-card', id: 'route-overview' },
    el('h2', { class: 'section-title', text: t('liveHourTitle') }), stats, channels)
}

function previewReason(reason) {
  if (reason === 'workbuddy' || reason === 'workbuddy-ai') return routeSiteName(reason)
  const english = {
    '使用请求中的模型名': 'Requested model name', '核对账号授权、模型权限与站点': 'Check authorization, model and site access',
    '仅手选账号': 'Manual account only', '新会话': 'New session', '跳过受限与冷却账号': 'Skip restricted accounts and cooldowns',
    '预留 20 积分和 5% 模型额度': 'Reserve 20 credits and 5% of the model quota',
    '该站点的慢速队列已满': 'Site queue full', '慢速队列等待': 'Waiting in the slow queue', '慢速模式': 'Slow mode',
    '仅使用已授权且确认免费的备选模型': 'Only authorized, verified free fallback models', '未启用': 'Off',
    '允许使用另一站点的已授权免费模型': 'Authorized free models on the other site allowed', '限当前站点': 'Current site only',
  }
  return lang() === 'en' && Object.hasOwn(english, reason) ? english[reason] : displayText(routeReason(reason))
}

function routePreviewResult() {
  const preview = state.routePreview
  const output = el('div', { id: 'route-result', role: 'status', 'aria-live': 'polite' })
  if (preview.requestId) output.append(localText('正在试算…', 'Checking the route…'))
  else if (preview.error) output.append(el('span', { class: 'account-error', text: localText('试算失败，请检查输入后重试。', 'Preview failed. Check the inputs and try again.') }))
  else if (preview.result) {
    const { steps, candidates, selected } = preview.result
    const target = item => [routeSiteName(item.site), routeAccountName(item.accountId), displayText(item.model)].join(' · ')
    const reason = row => row.reason ? el('span', { class: 'hint', text: previewReason(row.reason) }) : null
    output.append(el('strong', { class: 'route-selected', text: selected ? localText('选中 ', 'Selected ') + target(selected)
      : localText('没有可用候选', 'No eligible candidates') }))
    const stages = el('ol', { class: 'route-steps' })
    for (const step of steps) {
      const label = DEFAULT_ROUTE_ORDER.includes(step.id) || Object.hasOwn(FIXED_ROUTE_STAGES, step.id)
        ? routeStageName(step.id) : displayText(step.label || step.id)
      stages.append(el('li', null, label, step.locked && el('span', { class: 'badge', text: localText('固定', 'Fixed') }), reason(step)))
    }
    const options = el('div', { class: 'route-candidates' }, el('strong', { text: localText('候选账号', 'Candidates') }))
    for (const row of candidates) options.append(el('div', { class: 'route-channel' },
      el('span', { class: 'badge ' + (row.eligible ? 'success' : 'warning'), text: row.eligible ? localText('可选', 'Eligible') : localText('跳过', 'Skipped') }),
      el('span', { text: target(row) }), reason(row)))
    output.append(stages)
    if (candidates.length) output.append(options)
  }
  return output
}

function routePreviewCard() {
  const preview = state.routePreview
  const model = el('input', { class: 'input', type: 'text', value: preview.model, id: 'route-preview-model', list: 'route-models',
    placeholder: localText('模型 ID', 'Model ID'), 'aria-label': localText('试算模型', 'Preview model'), autocomplete: 'off', spellcheck: 'false' })
  const list = el('datalist', { id: 'route-models' })
  const models = new Set(Object.values(state.snap.providers || {}).flatMap(p => (p.available || []).map(m => m.id)))
  for (const id of models) if (id && !routeModelError(id)) list.append(el('option', { value: id }))
  model.addEventListener('input', () => { preview.model = model.value; clearRoutePreview() })
  const select = (key, label, choices) => {
    const input = el('select', { class: 'input', id: 'route-preview-' + key, 'aria-label': label })
    for (const [value, text] of choices) input.append(el('option', { value, selected: preview[key] === value, text }))
    input.value = preview[key]
    input.addEventListener('change', () => { preview[key] = input.value; clearRoutePreview() })
    return input
  }
  const run = () => {
    const routing = readRouting()
    if (!routing) return
    const id = preview.model.trim()
    if (!id || id.length > 256 || /[\s,，<>]/.test(id)) {
      showToast(localText('请输入有效的试算模型 ID，最多 256 位。', 'Enter a valid model ID of up to 256 characters for preview.'), 'error')
      return model.focus()
    }
    const prefix = /^(workbuddy|workbuddy-ai):/.exec(id)
    if (prefix && preview.site && preview.site !== prefix[1]) {
      showToast(localText('模型前缀与试算站点不一致。', 'The model prefix conflicts with the selected site.'), 'error')
      return model.focus()
    }
    preview.requestId = ++state.draftSequence
    post({ type: 'routing.preview', requestId: preview.requestId, model: id, site: preview.site, keyId: preview.keyId, routing })
    document.getElementById('route-result')?.replaceWith(routePreviewResult())
  }
  model.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) run() })
  return el('section', { class: 'card routing-card' },
    el('h2', { class: 'section-title', text: localText('只读试算', 'Route preview') }),
    el('p', { class: 'hint', text: localText('使用当前草稿和本机目录试算新对话，不保存设置、不发起模型请求。发送前会再核对模型权限和费用。',
      'Preview a new chat using the draft and local catalogue without saving or calling a model. Access and cost are checked again before dispatch.') }),
    el('div', { class: 'route-preview-fields' }, model, list,
      select('site', t('liveRouteSite'), [['', localText('自动选择站点', 'Automatic site')], ['workbuddy', t('liveChina')], ['workbuddy-ai', t('liveIntl')]]),
      select('keyId', localText('试算入口', 'Preview entry'), [['', localText('全局顺序', 'Global order')], ['local', localText('已认证本机 Key', 'Authenticated local key')]]),
      el('button', { type: 'button', class: 'btn route-preview', text: localText('试算', 'Preview'), on: { click: run } })), routePreviewResult())
}

function renderRoutingCenter(panel) {
  const values = routingValues()
  panel.replaceChildren(el('div', { class: 'section-head route-heading' },
    el('h2', { class: 'section-title' }, t('tabRouting'),
      el('span', { id: 'route-unsaved', class: 'badge warning', hidden: !state.routingDirty, text: localText('未保存', 'Unsaved') })), routeActions()),
  routeOverview(), el('div', { class: 'route-layout' }, routeOrderCard(values),
    el('div', { class: 'route-stack' }, slowModeCard(values.slowMode), routeModelCard(values.rows))),
  routePreviewCard(), renderRouting())
}

// A snapshot also contains editors and login state. A background read can update only the visible overview.
function requestOverview() {
  if (!['routing', 'log'].includes(state.tab) || panelGate.isHidden() || !state.snap) return
  const now = Date.now()
  const last = state.overview
  const interval = state.tab === 'routing' ? 5000 : 15000
  if (last?.tab === state.tab && now - last.at < (state.overviewReads.has(last.id) ? 30000 : interval)) return
  const id = ++state.draftSequence
  state.overview = { tab: state.tab, at: now, id }
  if (state.overviewReads.size >= 8) state.overviewReads.delete(state.overviewReads.values().next().value)
  state.overviewReads.add(id)
  post({ type: 'snapshot', requestId: id })
}

function renderRouting(actions) {
  const zh = lang() === 'zh', snap = state.snap
  const current = snap.settings?.routing || {}
  const draft = state.routingDraft
  const mode = draft.mode || current.mode || 'smart'
  const manual = mode === 'manual'
  const card = el('section', { class: 'card routing-card' }, el('h2', { class: 'section-title', text: zh ? '多账号路由策略' : 'Account routing' }))
  const modes = el('div', { class: 'route-modes', role: 'group', 'aria-label': zh ? '路由模式' : 'Routing mode' })
  for (const [id, labels] of Object.entries(ROUTE_LABELS)) modes.append(el('button', {
    class: 'btn small ' + (mode === id ? 'primary' : 'ghost'), type: 'button', id: 'mode-' + id,
    'aria-pressed': String(mode === id), title: labels[zh ? 2 : 3], text: labels[zh ? 0 : 1],
    on: { click: () => { draft.mode = id; changeRouting(); render() } },
  }))
  card.append(modes, el('p', { class: 'hint', text: manual ? t('routeManualNote') : (ROUTE_LABELS[mode] || ROUTE_LABELS.smart)[zh ? 2 : 3] }))
  const sites = el('div', { class: 'route-groups' })
  const selected = site => draft.manual[site] ?? current.manual?.[site] ?? ''
  const selectable = a => hasCurrentAccess(a) && a.chatAuthorized !== false && accountRoutingEnabled(a)
  for (const site of ['workbuddy', 'workbuddy-ai']) {
    const accounts = snap.accounts.filter(a => a.site === site)
    if (!accounts.length) continue
    const edition = t(site === 'workbuddy' ? 'liveChina' : 'liveIntl')
    const group = el('section', { class: 'route-group' },
      el('h3', { class: 'route-site', text: edition + ' · ' + accounts.length }))
    sites.append(group)
    if (manual) {
      const select = el('select', { class: 'input route-manual-select', id: 'route-' + site, 'aria-label': t('routeManualTitle') + ' · ' + edition })
      select.append(el('option', { value: '', text: t('routeManualPick') }))
      for (const a of accounts) select.append(el('option', {
        value: a.id, text: a.name, selected: selected(site) === a.id, disabled: !selectable(a),
      }))
      select.addEventListener('change', () => { draft.manual[site] = select.value; changeRouting(); render() })
      group.append(el('label', { class: 'route-manual' }, el('span', { text: t('routeManualTitle') }), select))
    }
    for (const [index, a] of accounts.entries()) {
      const status = needsLogin(a) ? t(a.isKey ? 'expired' : 'loginRequired') : a.expired ? t('awaitingRenewal') : a.authPaused ? t('authPaused')
        : Number.isFinite(a.credits?.total) ? (zh ? '余额 ' : 'Credits ') + a.credits.total : ''
      const row = el('div', { class: 'route-account' },
        el('div', { class: 'route-account-main' },
          el('strong', { class: 'route-account-title', text: a.name }),
          status && el('span', { class: 'hint route-account-bal', text: status }),
          accountBalanceReserved(a) ? el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }) : null))
      if (mode === 'order' || mode === 'weight') {
        const weighted = mode === 'weight'
        const key = mode, label = t(weighted ? 'routeWeight' : 'routeOrder')
        const input = el('input', { class: 'input', type: 'number', min: weighted ? '1' : '0', max: weighted ? '1000' : '10000',
          step: '1', value: draft.accounts[a.id]?.[key] ?? current.accounts?.[a.id]?.[key] ?? (weighted ? 1 : index), 'aria-label': label + ' ' + a.name })
        input.addEventListener('input', () => {
          if (!input.value || !Number.isFinite(Number(input.value))) return
          draft.accounts[a.id] = { ...draft.accounts[a.id], [key]: Number(input.value) }
          changeRouting()
        })
        row.append(el('label', { class: 'route-field' }, el('span', { text: label }), input))
      }
      if (hasCurrentAccess(a)) row.append(routingToggle(a))
      group.append(row)
    }
  }
  if (sites.childElementCount) card.append(sites)
  card.append(el('p', { class: 'hint', text: t('routingHint') }))
  if (actions) card.append(actions)
  return card
}

function renderNonChatModels(p) {
  const zh = lang() === 'zh'
  const media = Array.isArray(p.media) ? p.media : []
  const services = Array.isArray(p.services) ? p.services : []
  const images = media.filter((m) => (m.tags || []).indexOf('text-to-image') >= 0 || (m.tags || []).indexOf('image-to-image') >= 0)
  const videos = media.filter((m) => (m.tags || []).indexOf('text-to-video') >= 0 || (m.tags || []).indexOf('image-to-video') >= 0)
  const card = el('div', { class: 'card nonchat-card', 'data-site': p.site || '' })
  // Version badge: both builds show the same non-chat title, so tag which build the card lists.
  const siteKey = p.site === 'workbuddy-ai' ? 'workbuddy-ai' : 'workbuddy'
  card.append(el('div', { class: 'nonchat-head' },
    el('h3', { class: 'section-title', text: t('providerNonChatTitle') }),
    el('span', { class: 'badge ' + (siteKey === 'workbuddy-ai' ? 'info' : 'accent'), 'data-site': siteKey, text: siteKey === 'workbuddy-ai' ? t('nonChatIntl') : t('nonChatChina') }),
  ))
  const mediaOn = !state.snap || !state.snap.settings || state.snap.settings.mediaCatalog !== false
  const list = el('div', { class: 'nc-list' })
  const sitePrefix = (p.site === 'workbuddy-ai' ? 'workbuddy-ai' : 'workbuddy') + ':'
  const group = (title, rows) => {
    if (!rows.length) return
    const g = el('div', { class: 'nc-group' }, el('div', { class: 'nc-group-title', text: title }))
    const pills = el('div', { class: 'nc-pills' })
    for (const row of rows) {
      const labels = (row.kinds || row.tags || []).map(String)
      const typeTag = Array.isArray(row.tags) && (row.tags.indexOf('text-to-video') >= 0 || row.tags.indexOf('image-to-video') >= 0) ? 'video' : Array.isArray(row.tags) && (row.tags.indexOf('text-to-image') >= 0 || row.tags.indexOf('image-to-image') >= 0) ? 'image' : String(row.kind || '')
      pills.append(el('span', { class: 'nc-pill', 'data-type': typeTag, title: (row.desc || '') + (row.videoGeneration ? '\n' + JSON.stringify(row.videoGeneration) : '') },
        el('span', { class: 'nc-name', text: row.title || row.name || row.id }),
        el('span', { class: 'nc-id', text: row.id }),
        el('span', { class: 'nc-model-id', text: sitePrefix + row.id, title: '/v1/models' }),
        ...(typeTag ? [el('span', { class: 'nc-tag', text: typeTag })] : []),
        ...labels.map((label) => el('span', { class: 'nc-tag', text: label })),
      ))
    }
    g.append(pills)
    list.append(g)
  }
  group(t('providerMediaImage'), images)
  group(t('providerMediaVideo'), videos)
  group(t('providerServices'), services)
  if (!media.length) list.append(el('p', { class: 'hint', text: t('providerMediaNone') }))
  card.append(list, el('p', { class: 'hint nc-list-state', text: mediaOn ? t('providerMediaInList') : t('providerMediaNotListed') }), el('p', { class: 'hint', text: t('providerNonChatHint') }))
  return card
}

/** @param {TaskRow} row */
function taskCard(task, done, row) {
  const kids = []
  const reward = [task.rewardCredit != null ? t('tasksReward', { credit: String(task.rewardCredit) }) : '',
    task.rewardEnergy != null ? localText('能量 ', 'Energy ') + task.rewardEnergy : '', task.rewardBuddy ? 'Buddy' : ''].filter(Boolean).join(' · ')
  kids.push(el('div', { class: 'task-card-head' },
    el('span', { class: 'task-name', text: task.name }),
    done ? taskHint(t('tasksDone')) : null,
    reward ? el('span', { class: 'task-reward', text: reward }) : null,
  ))
  if (!done && task.action === 'accept' && /chat|对话/i.test(task.code + task.name)) kids.push(el('span', { class: 'hint', text: localText('接取后需本人对话', 'Requires a real conversation after acceptance') }))
  if (!done && Number(task.target) > 0) kids.push(el('div', { class: 'task-progress', text: t('tasksProgress', { current: String(task.current ?? '—'), target: String(task.target) }) }))
  if (task.endsAt) kids.push(el('span', { class: 'hint', text: localText('截至 ', 'Until ') + fmtTime(task.endsAt) }))
  if (!done) {
    let status = localText('进行中', 'In progress')
    if (task.pending) status = localText('结果待核对', 'Pending verification')
    else if (task.locked) status = localText('未解锁或已过期', 'Locked or expired')
    else if (task.action === 'claim') status = localText('待领取', 'Ready to claim')
    else if (task.action === 'accept') status = localText('待接取', 'Available')
    else if (task.manual) status = localText('请在官方应用中完成', 'Complete in the official app')
    kids.push(taskHint(status))
    if (task.code && ['claim', 'accept'].includes(task.action) && !task.pending && !task.locked) {
      const action = task.action, stale = row.stale || !!row.error
      const active = state.taskBatch?.requestId && state.taskBatch.action === action && state.taskBatch.accountIds.includes(row.id)
      const label = stale ? localText('请先刷新', 'Refresh first') : active ? localText('执行中…', 'Running…') : batchTitle(action)
      const button = taskButton(label, () => {
        if (!stale) startTaskAction(action, { type: 'tasks.' + action, account: row.id, code: task.code, period: task.period })
      }, taskBusy() || stale)
      button.setAttribute('aria-label', [label, row.name, task.name].join(' · '))
      button.classList.add('tc-' + action)
      kids.push(button)
    }
  }
  return el('div', { class: 'task-card' + (done ? ' is-done' : '') }, ...kids)
}

const TASK_SECTIONS = {
  travel: ['猫猫旅行', 'Buddy travel'], box: ['Buddy 盲盒 · 开盒额度', 'Buddy boxes · quota'],
  streak: ['能量 · 抽奖 · 连签兑换', 'Energy · lottery · streak rewards'], benefits: ['日常福利', 'Benefits'],
  compensation: ['官方补偿', 'Official compensation'], campaign: ['运营活动', 'Campaigns'],
}

/** @type {TaskLabels} */
const REWARD_LABELS = {
  gift: ['新手礼包', 'Starter gift'], travel: ['旅程', 'Trip'], buddy: ['当前 Buddy', 'Buddy'], destination: ['目的地', 'Destination'],
  quota: ['开盒额度', 'Box quota'], energy: ['能量', 'Energy'], streak: ['连签', 'Streak'],
  tier: ['兑换档位', 'Streak tier'], heat: ['活跃', 'Activity'], lottery: ['抽奖', 'Lottery'],
  compensation: ['补偿', 'Compensation'], campaign: ['活动任务', 'Campaign task'], voucher: ['券', 'Voucher'],
  campaign_starbucks_2026: ['星巴克协作', 'Starbucks'], campaign_reporter_2026: ['记者节', 'Journalists’ Day'],
  credit: ['积分', 'Credits'], days: ['天数', 'Days'], month: ['本月天数', 'Days this month'], next: ['下档', 'Next tier'],
  remaining: ['剩余', 'Remaining'], cards: ['补签卡', 'Make-up cards'], chances: ['机会', 'Chances'],
  affordable: ['额度', 'Allowance'], limit: ['单次上限', 'Per opening'], cost: ['单次能量', 'Energy per box'],
  score: ['活跃值', 'Score'], unused: ['未使用', 'Unused'], idle: ['空闲', 'Idle'], traveling: ['旅行中', 'Travelling'],
  arrived: ['到站待领', 'Arrived, reward pending'], closed: ['未开放', 'Closed'], active: ['进行中', 'Active'],
  claimable: ['可领取', 'Ready to claim'], manual: ['需本人完成', 'Personal action needed'], claimed: ['已领取', 'Claimed'],
  locked: ['未解锁', 'Locked'], available: ['可兑换', 'Redeemable'], redeemed: ['已兑换', 'Redeemed'],
}

/** @param {RewardItem} item @param {TaskRow} row @param {string} section @param {RewardSection} data @param {number} index */
function rewardCard(item, row, section, data, index) {
  const blocked = data.blocked || data.stopped
  /** @param {string} key */
  const label = key => Object.hasOwn(REWARD_LABELS, key) ? localText(...REWARD_LABELS[key]) : ''
  const facts = []
  if (item.type === 'voucher') facts.push(localText('活动券仅查询', 'Campaign voucher · read only'))
  else if (item.pending) facts.push(localText('待核对', 'Pending verification'))
  else if (blocked) facts.push(localText('待刷新', 'Refresh required'))
  else if (item.done) facts.push(t('tasksDone'))
  else if (item.disabled) facts.push(localText('暂不可执行', 'Currently unavailable'))
  else if (item.type === 'lottery' && typeof item.enabled === 'boolean') facts.push(label(item.enabled ? 'active' : 'closed'))
  else if (item.action === 'redeem') facts.push(label('available'))
  else if (item.action === 'gift') facts.push(label('claimable'))
  else if (item.state && label(item.state)) facts.push(label(item.state))
  if (item.limited) facts.push(localText('已达今日上限', 'Daily limit reached'))
  if (Number(item.target) > 0) facts.push((item.progress ?? '—') + '/' + item.target)
  for (const key of ['days', 'month', 'next', 'remaining', 'credit', 'energy', 'cards', 'chances', 'affordable', 'limit', 'cost', 'score', 'unused']) {
    if (Number.isFinite(item[key])) facts.push((key === item.type ? '' : label(key) + ' ') + item[key])
  }
  if (item.start || item.end) facts.push(fmtTime(item.start) + ' → ' + fmtTime(item.end))
  return el('div', { class: 'task-card' }, el('strong', { text: [label(item.type), item.name].filter(Boolean).join(' · ') }),
    el('span', { class: 'task-progress', text: facts.join(' · ') || (item.name ? '' : localText('状态待确认', 'Awaiting status')) }),
    item.action && data.revision && rewardChoice(row, section, data, item, index, 'card'))
}

function domesticPersonal(a) {
  return personalAccount(a) && a.site === 'workbuddy' && !a.intl && !a.authPaused && !tasksPaused(a)
}

function requestTasks(accounts, section = '', force = false) {
  const accountIds = accounts.filter(domesticPersonal).map(a => a.id)
  if (panelGate.isHidden() || taskBusy() || !accountIds.length) return
  const requestId = ++state.draftSequence
  state.taskRequest = { requestId, section, force }
  post({ type: 'tasks.refresh', accountIds, force, requestId, background: true, ...(section ? { section } : !force ? { includeTravel: true } : {}) })
}

function renderTasks(panel, accounts) {
  const byId = new Map((state.snap.tasks?.accounts || []).map(row => [row.id, row]))
  const rows = accounts.filter(domesticPersonal).map(a => byId.get(a.id) || { id: a.id, name: a.name, stale: true })
  if (!rows.length) {
    panel.replaceChildren(renderCheckin(accounts))
    return
  }
  const refreshButton = (section, title, caption) => {
    const busy = state.taskRequest?.section === section
    const button = taskButton(busy ? t('tasksBusy') : caption, () => {
      requestTasks(accounts, section, true)
      render()
    }, taskBusy())
    button.setAttribute('aria-label', caption + ' · ' + title)
    return button
  }
  const head = (a, at) => el('div', { class: 'tc-row' }, el('strong', { text: a.name }), at ? taskHint(t('tasksUpdated', { time: fmtTime(at) })) : null)
  const list = () => el('div', { class: 'tc-list' })
  const growth = list()
  const growthTitle = localText('成长任务', 'Growth tasks') + ' (' + rows.length + ')'
  const sweep = accounts.filter(canSweepRewards)
  const actions = el('div', { class: 'tc-batch-buttons' }, refreshButton('', growthTitle, t('tasksRefresh')),
    sweep.length ? batchButton('sweepEligible', sweep) : null)
  for (const a of rows) {
    const card = el('div', { class: 'tc-account' }, head(a, a.at))
    if (a.error) card.append(el('span', { class: 'account-error', text: taskErrorText(a.error) }))
    else if (a.stale) card.append(taskHint(state.taskRequest ? t('tasksBusy') : localText('请刷新任务以确认最新进度', 'Refresh to confirm current progress')))
    else if (!a.open?.length && !a.done?.length) card.append(taskHint(t('tasksEmpty')))
    for (const task of a.open || []) card.append(taskCard(task, false, a))
    for (const task of a.done || []) card.append(taskCard(task, true, a))
    growth.append(card)
  }
  const panels = [renderCheckin(accounts)]
  for (const [key, names] of Object.entries(TASK_SECTIONS)) {
    const section = ['compensation', 'campaign'].includes(key) ? 'benefits' : key
    const isTravel = section === 'travel'
    const body = list()
    const refresh = refreshButton(section, localText(...names), isTravel ? localText('刷新旅行', 'Refresh travel') : t('refresh'))
    if (section === 'benefits') refresh.title = localText('同步刷新福利、补偿和活动', 'Refresh benefits, compensation and campaigns together')
    for (const a of rows) {
      const s = a.sections?.[section] || {}
      /** @type {RewardItem[]} */
      const items = s.items || []
      const card = el('div', { class: 'tc-account' }, head(a, s.at))
      if (s.error) card.append(taskHint(taskErrorText(s.error)))
      if (s.blocked && !s.error) card.append(taskHint(localText('状态已变化，请刷新', 'Status changed. Refresh to continue.')))
      if (s.pending?.length) card.append(el('span', { class: 'account-error', text: localText('结果待核对，可刷新状态', 'Result pending. Refresh to check status.') }))
      const idle = items.some(i => i.type === 'travel' && i.state === 'idle')
      if (key === 'box' && items.length) {
        if (!idle) card.append(taskHint(localText('未确认旅行空闲，暂不开盒', 'Travel not confirmed idle. Opening paused.')))
        if (!items.some(i => i.type === 'quota' && (i.cost ?? 0) > 0)) card.append(taskHint(localText('未确认单次能量费用，暂不可开盒', 'Energy cost unknown. Opening disabled.')))
      }
      if (isTravel && items.some(i => i.type === 'buddy' && !i.name)) card.append(taskHint(localText('请在官方客户端核对 Buddy 和首次协议', 'Check your Buddy and agreement in the official client.')))
      let shown = 0
      items.forEach((item, index) => {
        if (section === 'benefits') {
          const group = item.type === 'compensation' ? 'compensation' : (item.type === 'voucher' || item.type.startsWith('campaign')) ? 'campaign' : 'benefits'
          if (group !== key) return
        }
        if (!Object.hasOwn(REWARD_LABELS, item.type) || (item.type === 'buddy' && (!isTravel || !item.name)) || (item.type === 'travel' && !isTravel)) return
        if (item.type === 'destination' && !s.revision) return
        card.append(rewardCard(item, a, section, s, index))
        shown++
      })
      if (isTravel && !s.blocked && !s.stopped && items.some(i => i.type === 'destination' && i.action === 'depart' && !i.disabled && !i.pending)) {
        card.append(taskHint(localText('自动任务在空闲时随机派出，手动可指定目的地。', 'Automatic trips pick a random destination when idle. Choose one for a manual trip.')))
        shown++
      }
      if (!shown && !s.error) card.append(taskHint(state.taskRequest?.section === section ? t('tasksBusy') : key === 'benefits' && s.at
        ? localText('未确认新手礼包资格，请在官方客户端查看', 'Check starter gift eligibility in the official client.') : localText('暂无数据', 'No data')))
      body.append(card)
    }
    panels.push(taskPanel(localText(...names), refresh, body, isTravel ? 'travel-section' : ''))
    if (isTravel) panels.push(taskPanel(growthTitle, actions, el('div', {}, taskHint(t('tasksHideNote')), growth)))
  }
  panel.replaceChildren(...panels)
}

function renderProvider(panel) {
  const snap = state.snap
  const kids = []
  const fwd = snap.forward || {}
  const origin = (snap.relay && (snap.relay.preferredOrigin || snap.relay.origin)) || fwd.address || ''
  const sites = ['workbuddy', 'workbuddy-ai'].filter(id => snap.providers?.[id])
  const statuses = Object.fromEntries(sites.map(id => [id, providerStatus(id, snap.providers[id])]))
  const canSync = sites.some(id => statuses[id].signedIn && snap.providers[id].enabled)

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

  const toolbar = el('div', { class: 'section-head provider-toolbar' },
      el('h2', { class: 'section-title', text: t('providerTitle') }),
      el('button', {
        class: 'btn small',
        type: 'button',
        disabled: !!snap.busy || !canSync,
        on: {
          click: () => post({ type: 'provider.sync' }),
        },
      }, icon('refresh', 14), el('span', { text: t('syncCatalog') })))
  kids.push(toolbar)
  kids.push(el('p', { class: 'hint provider-intro', text: t('providerHint') }))
  const settings = el('div', { class: 'provider-settings' })
  renderSettings(settings, 'models')
  const catalogs = el('div', { class: 'catalogs' })
  const media = el('div', { class: 'catalogs' })
  if (sites.length > 1) {
    const picker = el('div', { class: 'catalog-switch', role: 'group', 'aria-label': t('providerTitle') })
    const select = (id, remember = true) => {
      if (remember) state.catalogSite = id
      catalogs.setAttribute('data-selected', id)
      media.setAttribute('data-selected', id)
      for (const button of picker.children) button.setAttribute('aria-pressed', String(button.getAttribute('data-site') === id))
    }
    for (const id of sites) picker.append(el('button', {
      type: 'button', class: 'btn small', 'data-site': id, text: t(id === 'workbuddy' ? 'liveChina' : 'liveIntl'),
      on: { click: () => select(id) },
    }))
    select(state.catalogSite || sites.find(id => statuses[id].signedIn) || sites[0], false)
    toolbar.append(picker)
  }
  kids.push(catalogs)
  for (const siteId of sites) {
    const p = snap.providers[siteId]
    const status = statuses[siteId]
    const card = el('article', { class: 'card provider-card', 'data-site': siteId })
    const spinning = state.refreshingSite === siteId
    const refreshProvider = el('button', {
      class: 'btn small ghost provider-refresh' + (spinning ? ' spinning' : ''),
      type: 'button',
      disabled: !!state.refreshingSite || !status.signedIn || !p.enabled,
      'aria-label': t('refreshSite') + ' · ' + editionName(p),
      title: t('refreshSite'),
      on: {
        click: () => {
          if (state.refreshingSite || !status.signedIn || !p.enabled) return
          state.refreshingSite = siteId
          post({ type: 'provider.refresh', site: siteId })
          render()
        },
      },
    }, icon('refresh', 13), el('span', { text: spinning ? t('refreshSiteBusy') : t('refreshSite') }))
    card.append(
      el(
        'div',
        { class: 'provider-head' },
        el('span', { class: 'provider-name', text: t(siteId === 'workbuddy' ? 'nonChatChina' : 'nonChatIntl') }),
        el('span', { class: 'provider-status' },
          el('span', { class: 'badge ' + status.cls, text: status.text }),
          refreshProvider,
        ),
      ),
    )
    const dl = el('dl', { class: 'kv' })
    if (p.available?.length && !status.cached) {
      dl.append(el('dt', { text: localText('聊天目录', 'Chat catalogue') }), el('dd', { text: String(p.available.length) }),
        el('dt', { text: localText('已写入 Kettu', 'Registered in Kettu') }), el('dd', { text: String(status.count) }))
    }
    if (p.availableAt && (status.linked || status.cached)) {
      dl.append(el('dt', { text: t('catalogAt') }), el('dd', { text: fmtTime(p.availableAt) }))
    }
    const next = p.catalogAttemptAt + p.catalogTtlMinutes * 60000
    if (p.enabled && status.signedIn && p.catalogAttemptAt && next > snap.now) {
      dl.append(el('dt', { text: t('catalogNext') }), el('dd', { text: fmtTime(next) }))
    }
    if (dl.childElementCount) card.append(dl)
    if (p.needsRelayOrigin) card.append(el('div', { class: 'account-error provider-error', text: t('relayOriginNeeded') }))
    else if (p.lastError && status.signedIn && !p.relayConflict) {
      card.append(el('div', { class: 'account-error provider-error', text: t('failReason', { reason: p.lastError }) }))
    }
    if (status.cached) card.append(el('p', { class: 'hint provider-stale-hint', text: t('modelCatalogStaleHint') }))
    if (p.enabled && status.linked && p.available?.length) {
      card.classList.add('has-picker')
      card.append(el('div', { class: 'mp-slot', 'data-site': siteId }, renderModelPicker(siteId, p)))
      card.append(el('p', { class: 'hint provider-fetch', text: t('providerFetchModelsHint') }))
    } else if (p.enabled && !status.cached && (status.signedIn || p.keyOnly)) {
      const reason = p.keyOnly ? 'providerKeyOnly' : p.placeholder === 'error' ? 'modelCatalogErrorHint' : 'modelCatalogEmpty'
      card.append(el('p', { class: 'hint', text: t(reason) }))
    }
    catalogs.append(card)
    if (status.linked && (p.media?.length || p.services?.length)) {
      const nonChat = renderNonChatModels(p)
      nonChat.setAttribute('data-site', siteId)
      if (status.cached) nonChat.append(el('p', { class: 'hint provider-stale-hint', text: t('modelCatalogStaleHint') }))
      media.append(nonChat)
    }
  }
  if (media.childElementCount) kids.push(media)
  if (PANEL_TABS.includes('routing')) {
    kids.push(el('div', { class: 'section-head' }, el('strong', { text: t('tabRouting') }),
      el('button', { class: 'btn small', type: 'button', text: localText('管理路由策略', 'Manage routing'),
        on: { click: () => switchTab('routing') } }, icon('route', 14))))
  } else if (snap.accounts.length) kids.push(renderRouting(routeActions()))
  kids.push(settings)
  if (fwd.running === false) kids.unshift(el('div', { class: 'note warn-note', text: t('relayStopped') }))
  kids.push(el('p', { class: 'hint', text: t('providerModelsNote') }))
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: settings ------------------------------------------------------

const PREF_DEFAULTS = {
  checkinTime: '09:05',
  notify: true,
  registerProviders: true,
  mediaCatalog: true,
  loginWarmupMinutes: '0',
}

function prefsFromSnapshot(snap) {
  const s = (snap && snap.settings) || {}
  return {
    checkinTime: String(s.checkinTime || PREF_DEFAULTS.checkinTime),
    notify: s.notify !== false,
    registerProviders: s.registerProviders !== false,
    mediaCatalog: s.mediaCatalog !== false,
    loginWarmupMinutes: String(s.loginWarmupMinutes || 0),
  }
}

function renderSettings(panel, section = 'general') {
  const snap = state.snap
  if (!state.prefsDraft) state.prefsDraft = prefsFromSnapshot(snap)
  const draft = state.prefsDraft
  const kids = []

  const toggle = (key, titleKey) =>
    el('button', {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': String(!!draft[key]),
      'aria-label': t(titleKey),
      on: {
        click: () => {
          draft[key] = !draft[key]
          state.prefsDirtyKeys.add(key)
          render()
        },
      },
    })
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
      toggle(key, titleKey),
    )

  if (section === 'checkin') {
    const autoCard = el('div', { class: 'card pref-card auto-card' })
    const timeInput = (key, labelKey, value, ph, maxLen) => {
      const input = el('input', { class: 'input auto-time', type: 'text', value: value, placeholder: ph, 'aria-label': t(labelKey), maxlength: String(maxLen) })
      input.addEventListener('input', () => {
        draft[key] = input.value
        state.prefsDirtyKeys.add(key)
      })
      return input
    }
    const autoRow = (titleKey, descKey, timeNode, nextNode) =>
      el('div', { class: 'auto-row' },
        el('div', { class: 'auto-row-main' },
          el('div', { class: 'auto-row-text' },
            el('div', { class: 'pref-title', text: t(titleKey) }),
            el('div', { class: 'pref-desc', text: t(descKey) }),
          ),
          el('div', { class: 'auto-row-ctrl' }, timeNode),
        ),
        nextNode ? el('div', { class: 'auto-row-next' }, nextNode) : null,
      )
    const nextCheckin = taskNext(snap)
    autoCard.append(
      autoRow('setAutoCheckin', 'setAutoCheckinDesc', timeInput('checkinTime', 'setCheckinTime', draft.checkinTime, t('setCheckinTimePh'), 120), nextCheckin),
    )
    kids.push(autoCard)

  }
  // Notifications and models
  const genCard = el('div', { class: 'card pref-card' })
  if (section !== 'checkin') genCard.append(el('h2', { class: 'section-title', text: section === 'models' ? t('modelSettings') : t('settingsTitle') }))
  if (section === 'general') {
    const status = snap.workbuddyStatus
    if (status) {
      const zh = lang() === 'zh'
      const builds = (status.found || []).map(b => (b.client === 'workbuddy-ai' ? 'WorkBuddy AI ' : 'WorkBuddy ') + b.version)
      const label = status.error ? (zh ? '无法检测桌面安装' : 'Desktop detection unavailable')
        : builds.join(' · ') || (zh ? '未检测到桌面安装' : 'No desktop installation detected')
      genCard.append(el('div', { class: 'pref-row installation' },
        el('div', { class: 'pref-text' }, el('div', { class: 'pref-title', text: label }),
          el('div', { class: 'pref-desc', text: zh ? '仅检测安装版本。请在浏览器授权，设备验证由 WorkBuddy 完成。'
            : 'Version detection only. Sign in through the browser. WorkBuddy handles device verification.' })),
        el('button', { class: 'btn small ghost', type: 'button', text: zh ? '重新检测' : 'Check again',
          on: { click: () => post({ type: 'workbuddyStatus.refresh' }) } })))
    }
    genCard.append(switchRow('notify', 'setNotify', 'setNotifyDesc'))
  }
  if (section === 'models') {
    genCard.append(switchRow('registerProviders', 'setRegisterProviders', 'setRegisterProvidersDesc'))
    genCard.append(switchRow('mediaCatalog', 'providerMediaToggle', 'providerMediaToggleDesc'))
    const label = localText('新登录账号预热（分钟）', 'Sign-in warm-up (minutes)')
    const input = el('input', { class: 'input auto-time', type: 'number', id: 'login-warmup', 'aria-label': label,
      value: draft.loginWarmupMinutes, min: '0', max: '10080', step: '1' })
    input.addEventListener('input', () => {
      draft.loginWarmupMinutes = input.value
      state.prefsDirtyKeys.add('loginWarmupMinutes')
    })
    genCard.append(el('label', { class: 'pref-row', for: 'login-warmup' }, el('div', { class: 'pref-text' },
      el('div', { class: 'pref-title', text: label }), el('div', { class: 'pref-desc', text: localText(
        '0 表示关闭。预热期间新对话优先分配给其他可用账号，不影响签到。可在账号页提前结束。',
        'Set 0 to disable. New chats prefer other available accounts during warm-up. Check-ins continue. You can end it on Accounts.') })), input))
    kids.push(genCard)
  }

  const fields = section === 'checkin' ? ['checkinTime'] : section === 'models' ? ['registerProviders', 'mediaCatalog', 'loginWarmupMinutes'] : ['notify']
  const save = () => {
    if (section === 'models' && (!/^\d+$/.test(draft.loginWarmupMinutes) || Number(draft.loginWarmupMinutes) > 10080)) {
      showToast(localText('预热分钟数应为 0–10080 的整数。', 'Enter a whole number from 0 to 10080 minutes.'), 'error')
      return document.getElementById('login-warmup')?.focus()
    }
    const res1 = /^(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*[,，]\s*(?:[01]?\d|2[0-3]):[0-5]\d)?$/.test(String(draft.checkinTime || '').trim())
    if (section === 'checkin' && !res1) {
      showToast(t('timeInvalid'), 'error')
      return
    }
    state.savingPrefs = true
    const prefs = Object.fromEntries(fields.map((key) => [key, draft[key]]))
    postDraft({ type: 'prefs.save', scope: section, prefs: prefs }, prefs)
    render()
  }
  const reset = () => {
    for (const key of fields) { draft[key] = PREF_DEFAULTS[key]; state.prefsDirtyKeys.add(key) }
    render()
  }
  const actions = el(
    'div',
    { class: 'btn-row' },
    el('button', { class: 'btn primary', type: 'button', disabled: state.savingPrefs, on: { click: save } }, icon('check', 14), el('span', { text: t('saveSettings') })),
    el('button', { class: 'btn ghost', type: 'button', disabled: state.savingPrefs, on: { click: reset } }, el('span', { text: t('resetDefaults') })),
  )
  if (section === 'checkin') kids.push(actions)
  else genCard.append(actions)
  if (section === 'general') {
    if (state.accessShowKey && snap.access && !panelGate.isHidden()) {
      const { keyTail, lanIp, port, enabled, reverse } = snap.access
      const stamp = JSON.stringify([keyTail, lanIp, port, enabled, reverse?.active])
      if (state.accessRequested !== stamp) {
        state.accessRequested = stamp
        post({ type: 'access.get' })
      }
    }
    const [access, keyCard, ...connection] = renderAccessSection(snap)
    const groups = [
      ['basic', localText('常规', 'General'), [genCard]],
      ['api', localText('本机接入', 'Local API'), [keyCard, ...connection]],
      ['network', localText('网络', 'Network'), [access]],
    ]
    const all = groups.flatMap(([, , cards]) => cards)
    const filters = el('div', { class: 'filter-tools settings-groups', role: 'group', 'aria-label': t('settingsTitle') })
    for (const [id, label, cards] of [['all', t('liveAll'), all], ...groups]) {
      if (id !== 'all') for (const card of cards) {
        card.setAttribute('data-cat', id)
        card.setAttribute('data-settings-group', id)
      }
      filters.append(el('button', { type: 'button', class: 'btn small', id: 'settings-' + id, 'aria-pressed': String(id === state.settingsGroup),
        on: { click: () => {
          state.settingsGroup = id
          if (id !== 'api' && id !== 'all') hideAccessKey()
          render()
        } } }, label, el('b', { 'data-count-cat': id, text: String(cards.length) })))
    }
    filters.append(el('span', { class: 'hint', 'data-settings-summary': true,
      text: groups.length + localText(' 个分组', ' groups') + ' · ' + all.length + localText(' 张卡片', ' cards') }))
    kids.push(filters)
    if (state.settingsGroup === 'all') kids.push(el('div', { class: 'settings-stack' }, genCard, keyCard), access, ...connection)
    else kids.push(...groups.find(([id]) => id === state.settingsGroup)[2])
  }
  panel.replaceChildren.apply(panel, kids)
}

// ---- LAN access settings block (0.4.25; 0.4.26 fixed /workbuddy path + real LAN IP) ----

function hideAccessKey() {
  state.access = null
  state.accessRequested = ''
  state.accessShowKey = false
}

/** @param {{running:boolean, version:string, hostname?:string, lastError?:string, state:string, reason:string}} native @param {string} version */
function nativeStatusText(native, version) {
  if (native.running) {
    return [t('accessNativeOn', { v: native.version || '—' }),
      native.version && native.version !== version && localText('伴随程序版本与插件不同', 'Companion and plugin versions differ'),
      native.hostname && t('accessNativeHost', { h: native.hostname }),
      native.lastError && localText('网络信息读取失败', 'Network detection failed')].filter(Boolean).join(' · ')
  }
  if (native.state === 'starting' || (native.state === 'unknown' && !native.reason)) return localText('正在连接…', 'Connecting…')
  /** @type {TaskLabels} */
  const reasons = {
    missing: ['缺少适用于本机的程序，请检查 Windows x64 安装包', 'Check that the Windows x64 companion is installed'],
    permission: ['Kettu 未允许启动，请检查插件权限和程序确认', 'Check permissions and program approval in Kettu'],
    stopped: ['已停止，请在插件页启动', 'Stopped. Start it on the plugin page'],
    down: ['多次退出，请在插件页检查后启动', 'Repeated exits. Check and start it on the plugin page'],
    start: ['启动失败，可点重新检测', 'Start failed. Try detecting again'],
    handshake: ['未收到握手响应，可点重新检测', 'No handshake response. Try detecting again'],
    exit: ['进程已退出，正在重试', 'Exited. Retrying'],
  }
  return reasons[native.reason] ? localText(...reasons[native.reason]) : t('accessNativeOff')
}

function renderAccessSection(snap) {
  const summary = (snap && snap.access) || {}
  const info = state.accessShowKey ? state.access : null
  const enabled = (snap && snap.access && snap.access.enabled === true) || (!snap && info && info.enabled === true)
  const lanIp = String((info && info.lanIp) || summary.lanIp || '')
  const native = snap.native || summary.native || info?.native
  const fixed = (info && info.fixed) || null
  const fixedOn = !!(fixed && fixed.active)
  const host = 'loopback'
  const zh = lang() === 'zh'
  const card = el('section', { class: 'card pref-card access-card' }, el('h2', { class: 'section-title', text: t('secAccess') }))
  const kids = [card]
  const sw = el('button', {
    class: 'switch',
    type: 'button',
    role: 'switch',
    'aria-checked': String(enabled),
    'aria-label': t('accessEnable'),
    on: { click: () => { if (state.accessBusy) return; state.accessBusy = true; post({ type: 'access.save', lan: !enabled }) } },
  })
  card.append(
    el('div', { class: 'pref-row' },
      el('div', { class: 'pref-text' },
        el('div', { class: 'pref-title', text: t('accessEnable') }),
        el('div', { class: 'pref-desc', text: t('accessEnableDesc') })),
      sw),
  )
  // Tier 3 native companion status (0.5.0): shows whether real LAN IPs are auto-detected.
  if (native) {
    card.append(el('div', { class: 'pref-row access-native-row' },
      el('div', { class: 'pref-text' },
        el('div', { class: 'pref-title', text: t('accessNativeLabel') }),
        el('div', { class: 'pref-desc access-native-state', text: nativeStatusText(native, snap.version) })),
    ))
  }
  // Editable access key: the key is shown here in the Settings page only.
  const shownKey = state.accessKeyDirty ? state.accessKeyDraft : (info?.key || '')
  const keyInput = el('input', {
    class: 'input access-key-input',
    type: state.accessShowKey ? 'text' : 'password',
    value: shownKey,
    placeholder: summary.hasKey ? '••••••••' : t('accessKeyPh'),
    'aria-label': t('accessKeyLabel'),
    autocomplete: 'off',
    spellcheck: 'false',
  })
  keyInput.addEventListener('input', () => { state.accessKeyDraft = keyInput.value; state.accessKeyDirty = true })
  const saveKey = () => {
    if (state.accessBusy || !state.accessKeyDirty) return
    const value = state.accessKeyDraft.trim()
    if (!/^[A-Za-z0-9._-]{8,64}$/.test(value)) { showToast(t('accessKeyInvalid'), 'error'); return }
    state.accessBusy = true
    postDraft({ type: 'access.save', key: value }, { field: 'key', value: state.accessKeyDraft })
  }
  const keyCard = el('section', { class: 'card pref-card key-settings' },
    el('h2', { class: 'section-title', text: t('accessKeyLabel') }),
    el('div', { class: 'pref-desc', text: t('accessKeyDesc') }),
    el('div', { class: 'access-key-row' },
      keyInput,
      el('button', { class: 'btn small ghost access-show', type: 'button', 'aria-expanded': String(state.accessShowKey), on: { click: () => {
        state.accessShowKey = !state.accessShowKey
        state.accessRequested = ''
        state.access = null
        render()
      } } }, el('span', { text: t(state.accessShowKey ? 'accessKeyHide' : 'accessKeyShow') })),
      el('button', { class: 'btn small ghost', type: 'button', disabled: !summary.hasKey, text: t('accessKeyCopy'),
        on: { click: () => post({ type: 'access.copy', kind: 'key' }) } }),
      el('button', { class: 'btn small primary', type: 'button', on: { click: saveKey } }, el('span', { text: t('accessKeySave') })),
      el('button', { class: 'btn small ghost', type: 'button', on: { click: () => { if (state.accessBusy) return; state.accessBusy = true; post({ type: 'access.regenerate' }) } } }, icon('refresh', 13), el('span', { text: t('accessKeyRegenerate') })),
    ))
  const scopeSelect = el('select', { class: 'input access-scope', 'aria-label': zh ? '本机密钥访问范围' : 'Local key access scope', disabled: state.accessBusy },
    ...[['all', zh ? '全部' : 'All'], ['chat', zh ? '仅聊天' : 'Chat only'], ['media', zh ? '仅媒体' : 'Media only']].map(([value, text]) =>
      el('option', { value, text, selected: value === (summary.scope || 'all') })))
  scopeSelect.addEventListener('change', () => {
    if (state.accessBusy) return
    state.accessBusy = true
    scopeSelect.disabled = true
    post({ type: 'access.save', scope: scopeSelect.value })
  })
  keyCard.append(el('div', { class: 'pref-row' },
    el('div', { class: 'pref-text' },
      el('div', { class: 'pref-title', text: zh ? '本机密钥访问范围' : 'Local key access scope' }),
      el('div', { class: 'pref-desc', text: zh ? '保存后限制本机密钥的目录与接口。媒体包括图片、视频、语音、嵌入和媒体 MCP。' : 'Limits catalogues and endpoints for the local key. Media includes images, video, speech, embeddings and media MCP.' })), scopeSelect))
  kids.push(keyCard)
  // This computer's LAN IPv4: auto-detected by the native companion (Tier 3), switchable per adapter,
  // with a manual override kept for compatibility and for hosts without the companion.
  const shownIp = state.accessLanIpDirty ? state.accessLanIpDraft : lanIp
  const ipInput = el('input', {
    class: 'input access-lanip-input',
    type: 'text',
    value: shownIp,
    placeholder: t('accessHostPh'),
    'aria-label': t('accessHostLabel'),
    autocomplete: 'off',
    spellcheck: 'false',
  })
  ipInput.addEventListener('input', () => { state.accessLanIpDraft = ipInput.value; state.accessLanIpDirty = true })
  const saveIp = () => {
    if (state.accessBusy) return
    const value = String(state.accessLanIpDirty ? state.accessLanIpDraft : shownIp || '').trim()
    if (value && !/^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})$/.test(value) || value.split('.').some((part) => Number(part) > 255)) {
      showToast(t('accessHostInvalid'), 'error')
      return
    }
    state.accessBusy = true
    postDraft({ type: 'access.save', lanIp: value }, { field: 'ip', value: state.accessLanIpDraft })
  }
  const lanList = (info && Array.isArray(info.lanIps) && info.lanIps.length ? info.lanIps : (summary && Array.isArray(summary.lanIps) ? summary.lanIps : []))
  const sourceText = info && info.lanIpSource === 'native' ? t('accessDetected') : info && info.lanIpSource === 'manual' ? t('accessManual') : ''
  card.append(
    el('div', { class: 'access-block', 'data-access-source': (info && info.lanIpSource) || '' },
      el('div', { class: 'pref-title', text: t('accessHostLabel') + (sourceText ? ' · ' + sourceText : '') }),
      el('div', { class: 'access-key-row' },
        ipInput,
        el('button', { class: 'btn small primary', type: 'button', on: { click: saveIp } }, el('span', { text: t('accessHostSave') })),
        el('button', { class: 'btn small ghost access-detect', type: 'button', on: { click: () => { if (state.accessBusy) return; state.accessBusy = true; post({ type: 'access.detect' }) } } }, icon('refresh', 13), el('span', { text: t('accessDetect') })),
      ),
      lanList.length
        ? el('div', { class: 'access-lanips' },
            el('span', { class: 'access-lanips-label', text: t('accessLanIpsLabel') }),
            ...lanList.map((ip) => el('button', {
              class: 'btn small access-lanip-chip' + (ip === lanIp ? ' primary' : ' ghost'),
              type: 'button',
              'data-ip': ip,
              on: { click: () => { if (state.accessBusy || ip === lanIp) return; state.accessBusy = true; post({ type: 'access.save', lanIp: ip }) } },
            }, el('span', { text: ip }))))
        : null,
      el('p', { class: 'hint access-hint', text: t('accessHostHint') }),
    ),
  )
  if (!info) {
    if (state.accessShowKey) card.append(el('p', { class: 'hint access-hint', text: summary.running === false ? t('accessNotRunning') : t('bootLoading') }))
    return kids
  }
  if (!info.running) card.append(el('p', { class: 'hint access-hint', text: t('accessNotRunning') }))
  if (!info.key) card.append(el('p', { class: 'hint access-hint', text: t('accessKeyMissing') }))
  const copyBtn = (kind, hostName, id, aria, disabled, fixedRow) => el('button', {
    class: 'btn small ghost access-copy',
    type: 'button',
    disabled: !!disabled,
    'data-copy': kind + (id ? ':' + id : '') + ':' + (hostName || host) + (fixedRow ? ':fixed' : ''),
    'aria-label': aria || t('accessCopy'),
    title: t('accessCopy'),
    on: { click: () => { if (!disabled) post(Object.assign({ type: 'access.copy', kind: kind, host: hostName || host, id: id || '' }, fixedRow ? { fixed: true } : {})) } },
  }, el('span', { text: t('accessCopy') }))
  const kvRows = []
  kvRows.push(el('dt', { text: t('accessPortLabel') }), el('dd', {},
    el('span', { class: 'mono', text: String(info.port) }), el('span', { class: 'access-row-note', text: t('accessPortDesc') })))
  kvRows.push(el('dt', { text: t('accessLoopbackBase') }), el('dd', {},
    el('span', { class: 'mono access-url', text: info.base.loopback || '—' }), copyBtn('base', 'loopback', '', t('accessCopy') + ' ' + t('accessLoopbackBase'), !info.base.loopback)))
  kvRows.push(el('dt', { text: t('accessAuthHeader') }), el('dd', {},
    el('span', { class: 'mono access-url', text: info.authHeader }), copyBtn('auth', host, '', t('accessCopy') + ' ' + t('accessAuthHeader'))))
  const addresses = el('section', { class: 'card pref-card access-addresses' },
    el('h2', { class: 'section-title', text: zh ? '连接地址与鉴权' : 'Addresses and authentication' }))
  addresses.append(el('dl', { class: 'kv access-kv' }, ...kvRows))
  // Fixed-address proxy (0.5.0): the LAN origin on the fixed port with no random segment.
  if (fixed) {
    const fixedRows = []
    fixedRows.push(el('dt', { text: t('accessFixedBase') }), el('dd', {},
      fixedOn && fixed.lan
        ? el('span', { class: 'mono access-url access-fixed-url', text: fixed.lan })
        : el('span', { class: 'access-row-note access-fixed-off', text: fixed.error ? t('accessFixedError').replace('{e}', String(fixed.error)) : t('accessFixedOff') }),
      copyBtn('base', 'fixed', '', t('accessCopy') + ' ' + t('accessFixedBase'), !(fixedOn && fixed.lan))))
    addresses.append(el('dl', { class: 'kv access-kv access-fixed-kv' }, ...fixedRows))
  }
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessKeyHint') }))
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessPathNote') }))
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessAuthNote') }))
  const hostRow = el('h2', { class: 'section-title', text: t('accessEndpointsTitle') })
  const rows = info.endpoints?.loopback || []
  const table = el('div', { class: 'access-endpoints', role: 'table' })
  for (const row of rows) {
    table.append(el('div', { class: 'access-ep' + (row.id === 'mcp' ? ' is-mcp' : '') + (row.fixed ? ' is-fixed' : ''), role: 'row', 'data-endpoint': row.id },
      el('span', { class: 'access-ep-method', text: row.method }),
      el('span', { class: 'access-ep-body' },
        el('span', { class: 'access-ep-label', text: zh ? row.zh : row.en }),
        el('span', { class: 'mono access-ep-url', text: row.url || row.path })),
      copyBtn('endpoint', host, row.id, t('accessCopy') + ' ' + (zh ? row.zh : row.en), !row.url, row.fixed === true)))
  }
  kids.push(addresses, el('section', { class: 'card pref-card endpoint-card' }, hostRow, table, el('p', { class: 'hint access-hint', text: t('accessMcpNote') })))
  return kids
}

// ---- render: log -----------------------------------------------------------

// First match wins. A log classification never changes an account's authorization or cooldown.
const LOG_CATEGORIES = [
  ['12153 / 会话吊销', '12153 / Session revocation', /(^|\D)12153(?!\d)|refresh token revoked|externalrevocation|吊销/i],
  ['11140 / 账号封禁', '11140 / Account restricted', /(^|\D)11140(?!\d)|账号封禁|account restricted/i],
  ['6004 / 额度撞线', '6004 / Quota reached', /(^|\D)6004(?!\d)|frequency limit|撞线|额度耗尽/i],
  ['工具调用截断', 'Truncated tool call', /工具调用.{0,6}(剪断|截断|不完整)|truncated[_ -]tool[_ -]call|tool[_ -]call.*truncat|参数\s*json\s*不完整/i],
  ['429 / 上游限流', '429 / Rate limit', /(^|\D)429(?!\d)|rate.?limit|限流|冷却/i],
  ['401 / 凭证失效', '401 / Credential expired', /(^|\D)401(?!\d)|invalid_grant|token expired|凭证失效|登录已过期/i],
  ['5xx / 上游异常', '5xx / Upstream error', /(^|\D)5\d\d(?!\d)|timeout|aborted|超时/i],
  ['其他', 'Other', /./s],
]

function logSummary(entries, levels) {
  const now = Date.now()
  const cutoff = state.logWindow === 'hour' ? now - 3600000 : state.logWindow === 'today' ? Date.parse(bjToday() + 'T00:00:00+08:00') : 0
  const groups = new Map(), filtered = []
  const categoryName = index => localText(...LOG_CATEGORIES[index])
  for (const entry of entries) {
    if (!['warn', 'error'].includes(entry.level)) continue
    const at = Number.isFinite(entry.at) && entry.at > 0 ? entry.at : 0
    if (at < cutoff || at > now) continue
    const category = LOG_CATEGORIES.findIndex(([, , match]) => match.test(entry.text || ' '))
    const key = entry.level + '-' + category
    if (key === state.logFilter) filtered.push(entry)
    const group = groups.get(key) || { key, category, level: entry.level, at: 0, count: 0, latestCount: 0 }
    group.count++
    if (at >= group.at) {
      group.latestCount = at === group.at ? group.latestCount + 1 : 1
      group.at = at
      group.sample = displayText(entry.text).slice(0, 120)
    }
    groups.set(key, group)
  }
  // Snapshot entries have no sequence number. Count equal timestamps so a second event can light up the group.
  const acknowledge = group => {
    const prev = state.logRead.get(group.key)
    if (!prev || group.at > prev.at || (group.at === prev.at && group.latestCount > prev.count)) {
      state.logRead.set(group.key, { at: group.at, count: group.latestCount })
    }
  }
  const items = [...groups.values()]
  for (const group of items) {
    const prev = state.logRead.get(group.key)
    group.read = !!prev && (prev.at > group.at || (prev.at === group.at && prev.count >= group.latestCount))
  }
  items.sort((a, b) => a.read - b.read || a.category - b.category || b.count - a.count || b.at - a.at)
  const unread = items.filter(g => !g.read).length
  const windows = el('div', { class: 'filter-tools', role: 'group', 'aria-label': localText('时间范围', 'Time range') })
  for (const [id, zh, en] of [['hour', '近 1 小时', 'Last hour'], ['today', '今日', 'Today'], ['all', '全部缓冲', 'All buffered']]) {
    windows.append(el('button', { class: 'btn small', id: 'log-' + id, type: 'button', 'aria-pressed': String(state.logWindow === id),
      text: localText(zh, en), on: { click: () => { state.logWindow = id; render() } } }))
  }
  const list = el('div', { class: 'log-groups' })
  for (const group of items) {
    if (state.logHideRead && group.read) continue
    const name = categoryName(group.category), label = name + ' · ' + levels[group.level]
    const active = state.logFilter === group.key
    const filter = el('button', { class: 'btn small log-filter', id: 'filter-log-' + group.key, type: 'button', 'aria-pressed': String(active),
      text: localText('查找', 'Filter'), 'aria-label': localText('查找 ', 'Filter ') + label, on: { click: () => {
        state.logFilter = active ? '' : group.key
        render()
        const rows = document.querySelector('.log-list')
        if (rows) { rows.scrollTop = 0; rows.focus() }
      } } })
    const mark = group.read ? localText('标为未读', 'Mark unread') : localText('标为已读', 'Mark read')
    list.append(el('div', { class: 'log-group', 'data-read': String(group.read) },
      el('div', { class: 'log-sample' }, el('div', { class: 'filter-tools' },
        el('span', { class: 'badge ' + (group.level === 'error' ? 'danger' : 'warning'), text: levels[group.level] }),
        el('strong', { text: name }), el('b', { text: '× ' + group.count })),
      el('span', { text: [beijingTime(group.at).slice(5), group.sample].filter(Boolean).join(' · ') })),
      el('div', { class: 'filter-tools' }, filter, el('button', { class: 'btn small ghost log-mark', id: 'mark-' + group.key,
        type: 'button', text: mark, 'aria-label': mark + ' · ' + label, on: { click: () => {
          if (group.read) state.logRead.delete(group.key)
          else acknowledge(group)
          render()
        } } }))))
  }
  if (!list.childElementCount) list.append(el('span', { class: 'hint', text: localText('此范围内暂无匹配的错误或警告', 'No matching errors or warnings in this range') }))
  const summary = el('section', { class: 'card log-summary' },
    el('div', { class: 'section-head' }, el('h2', { class: 'section-title', text: localText('错误与警告汇总', 'Errors and warnings') }),
      el('span', { class: 'hint', role: 'status', text: localText('未读分组 ', 'Unread groups ') + unread + '/' + items.length + ' · UTC+8' })),
    el('div', { class: 'section-head' }, windows, el('div', { class: 'filter-tools' },
      el('button', { type: 'button', class: 'btn small', id: 'log-hide-read', 'aria-pressed': String(state.logHideRead),
        text: localText('隐藏已读', 'Hide read'), on: { click: () => { state.logHideRead = !state.logHideRead; render() } } }),
      taskButton(localText('全部标为已读', 'Mark all read'), () => { items.forEach(acknowledge); render() }, !unread))), list)
  const [level, index] = state.logFilter.split('-')
  const filterName = state.logFilter ? levels[level] + ' · ' + categoryName(index) : ''
  return { summary, filtered: state.logFilter ? filtered : entries, filterName }
}

function renderLog(panel) {
  const snap = state.snap
  const levels = lang() === 'zh' ? { ok: '成功', error: '错误', warn: '警告', info: '信息' }
    : { ok: 'Success', error: 'Error', warn: 'Warning', info: 'Info' }
  const { summary, filtered, filterName } = logSummary(snap.log, levels)
  const kids = []
  kids.push(
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('logTitle') + ' · ' + filtered.length }),
      filterName && el('button', { type: 'button', class: 'btn small log-reset', on: { click: () => {
        state.logFilter = ''
        render()
      } } }, filterName, icon('x', 13), localText('清除查找', 'Clear filter')),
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
  if (!filtered.length) {
    kids.push(el('div', { class: 'note' }, el('p', { text: t('logEmpty') })))
  } else {
    const list = el('div', { class: 'log-list', role: 'list', tabindex: '0', 'aria-label': t('logTitle') })
    for (const entry of filtered) {
      const time = beijingTime(entry.at).slice(5)
      const level = Object.hasOwn(levels, entry.level) ? entry.level : 'info'
      list.append(el('div', { class: 'log-row ' + level, role: 'listitem' },
        el('div', { class: 'record-copy' },
          el('strong', { text: [displayText(entry.accountName), time].filter(Boolean).join(' · ') }),
          el('span', { class: 'log-text', text: displayText(entry.text) })),
        el('span', { class: 'record-state', text: levels[level] })))
    }
    kids.push(list)
  }
  const top = panel.querySelector('.log-list')?.scrollTop || 0
  panel.replaceChildren(summary, el('section', { class: 'card log-card' }, ...kids))
  if (top && filtered.length) panel.querySelector('.log-list').scrollTop = top
}

// ---- render all ------------------------------------------------------------
const liveDuration = (r) => ((r.durationMs === undefined ? Math.max(0, Date.now() - r.startedAt) : r.durationMs) / 1000).toFixed(1) + 's'
const liveMs = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(2) + 's' : Math.round(ms) + 'ms')
const livePct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)
const liveTokenText = (n) => (n >= 1000 ? (Math.round(n / 100) / 10) + 'K' : String(Math.round(n)))
const liveNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// Pick by time even for older unsorted data.
function latestRequest(rows) {
  return rows.reduce((latest, row) => !latest || row.startedAt > latest.startedAt ? row : latest, null)
}

function liveSelectedRow(rows, newest = latestRequest(rows)) {
  if (!state.liveFollowing && state.liveSelected) {
    const hit = rows.find((r) => r.id === state.liveSelected)
    if (hit) return hit
    state.liveSelected = ''
    state.liveFollowing = true
  }
  state.liveSelected = newest ? newest.id : ''
  return newest
}

function liveStageLabel(row) {
  return t({ prepare: 'livePrepare', route: 'liveRoute', open: 'liveOpen', response: 'liveResponse', complete: 'liveComplete', headers: 'liveHeaders', interrupted: 'liveInterrupted' }[row.stage] || 'liveFailed')
}

// Buckets the selected request's timestamps into prepare / open / first byte / stream.
// tPreparedMs = route+prepare done; tOpenMs = upstream headers; tFirstByteMs = first data; tEndMs = total.
function liveTimingOf(row) {
  const duration = liveNum(row.durationMs)
  const endMark = liveNum(row.tEndMs)
  const prepared = liveNum(row.tPreparedMs)
  const opened = liveNum(row.tOpenMs)
  const firstByte = liveNum(row.tFirstByteMs)
  const running = row.state === 'running'
  const now = running ? Math.max(0, Date.now() - row.startedAt) : 0
  let total = endMark === null ? duration : duration === null ? endMark : Math.max(endMark, duration)
  if (prepared === null && opened === null && firstByte === null && total === null) return null
  if (running) total = Math.max(total === null ? 0 : total, now)
  // Reached checkpoints, clamped to non-decreasing order within the measured span.
  // Each mark is the END of its stage: prepare [0,tPrepared], open [tPrepared,tOpen],
  // firstByte [tOpen,tFirstByte], stream [tFirstByte,tEnd].
  const span = total === null ? Math.max(prepared || 0, opened || 0, firstByte || 0) : total
  const marks = {}
  let prev = 0
  for (const [key, value] of [['prepare', prepared], ['open', opened], ['firstByte', firstByte]]) {
    if (value === null) continue
    prev = Math.max(prev, Math.min(value, span))
    marks[key] = prev
  }
  const end = total === null ? span : total
  const values = { prepare: 0, open: 0, firstByte: 0, stream: 0 }
  if (marks.prepare === undefined && marks.open === undefined && marks.firstByte === undefined) values.prepare = end
  let from = 0
  for (const key of ['prepare', 'open', 'firstByte']) {
    if (marks[key] === undefined) continue
    values[key] = Math.max(0, marks[key] - from)
    from = marks[key]
  }
  if (marks.firstByte !== undefined) values.stream = Math.max(0, end - marks.firstByte)
  const stages = []
  for (const key of ['prepare', 'open', 'firstByte', 'stream']) {
    if (key === 'stream') {
      if (marks.firstByte === undefined) continue
    } else if (marks[key] === undefined) continue
    stages.push({ key: key, ms: values[key] })
  }
  // Failed rows highlight the stage they stopped in (the last stage that ran).
  let failedStage = ''
  if (!running && row.state === 'failed') failedStage = stages.length ? stages[stages.length - 1].key : ''
  return { total: end, prepared: prepared, open: opened, firstByte: firstByte, stages: stages, failedStage: failedStage, running: running }
}

function liveSvg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  if (attrs) for (const key of Object.keys(attrs)) if (attrs[key] !== undefined && attrs[key] !== null) node.setAttribute(key, String(attrs[key]))
  return node
}

function liveChevron() {
  const svg = liveSvg('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true', class: 'live-flow-arrow' })
  svg.append(liveSvg('path', { d: 'M3 8h9M8.5 4.5 12 8l-3.5 3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
  return svg
}

// 1. Route overview: KETTU / client → model → version → account → result.
function liveRouteSection(row) {
  const card = el('section', { class: 'live-card live-flow-card' })
  card.append(el('div', { class: 'live-card-head' }, el('h3', { class: 'live-card-title', text: t('liveRouteTitle') }),
    row ? el('span', { class: 'live-card-sub' }, document.createTextNode(new Date(row.startedAt).toLocaleTimeString(lang(), { hour12: false }) + ' · '), el('span', { class: 'live-duration', 'data-live-id': row.id, text: liveDuration(row) })) : null))
  if (!row) {
    card.append(el('p', { class: 'live-empty', text: t('liveRoutePick') }))
    return card
  }
  const statusKey = row.state === 'running' ? 'liveRunning' : row.status === 429 ? 'liveLimited' : row.status === 401 ? 'liveExpired' : row.state === 'done' ? 'liveDone' : 'liveFailed'
  const statusTone = row.state === 'running' ? 'running' : row.status === 429 || row.status === 401 ? 'warning' : row.state === 'done' ? 'success' : 'danger'
  const flow = el('div', { class: 'live-flow' })
  const node = (kind, label, value, sub, tone) => {
    const box = el('div', { class: 'live-flow-node ' + kind + (tone ? ' ' + tone : '') },
      el('div', { class: 'live-flow-label', text: label }),
      el('div', { class: 'live-flow-value', text: value || '—', title: value || '' }),
      sub ? el('div', { class: 'live-flow-sub', text: sub, title: sub }) : null)
    return box
  }
  const requested = row.requestedModel || row.model || '—'
  const resolved = row.model || ''
  const resolvedSub = resolved && resolved !== requested ? t('liveRouteResolved', { model: resolved }) : row.path || ''
  const site = row.site ? (row.site === 'workbuddy-ai' ? t('liveIntl') : t('liveChina')) : t('livePending')
  const accountSub = row.uidTail ? 'UID …' + row.uidTail : ''
  const status = row.status ? 'HTTP ' + row.status : t(statusKey)
  const resultValue = row.state === 'running' ? t('liveRunning') : row.state === 'done' ? t('liveDone') + ' · ' + status : t(statusKey) + (row.status ? ' · ' + status : '')
  const resultSub = liveStageLabel(row) + (row.error ? ' · ' + row.error : '')
  const accountNode = node('account', t('liveRouteAccount'), row.accountName || '—', accountSub)
  const steps = [
    node('client', t('liveRouteClient'), 'KETTU', row.path || ''),
    node('model', t('liveRouteModel'), requested, resolvedSub),
    node('site', t('liveRouteSite'), site, row.stream ? 'stream' : 'json'),
    accountNode,
    node('result', t('liveRouteResult'), resultValue, resultSub, 'tone-' + statusTone),
  ]
  for (let i = 0; i < steps.length; i++) {
    if (i) flow.append(el('span', { class: 'live-flow-link', 'aria-hidden': 'true' }, liveChevron()))
    flow.append(steps[i])
  }
  if (row.source === 'mcp') card.append(el('p', { class: 'hint', text: t('usageSourceMcp') + ' · ' + (row.kind ? usageKindLabel(row.kind) : '') }))
  card.append(flow)
  // Request summary: time · duration · HTTP · tokens · credits.
  const usage = row.usage || {}
  const summary = el('div', { class: 'live-flow-summary' })
  const bits = [
    new Date(row.startedAt).toLocaleTimeString(lang(), { hour12: false }),
    liveDuration(row),
    row.status ? 'HTTP ' + row.status : 'HTTP —',
    (usage.total_tokens !== undefined ? usage.total_tokens : '—') + ' tokens',
    row.credits === undefined ? t('liveNoCredits') : row.credits + ' ' + t('liveCredits') + ' · ' + t(row.creditSource === 'balance-delta' ? 'liveDelta' : 'liveUpstream'),
  ]
  for (const text of bits) summary.append(el('span', { class: 'live-summary-bit', text }))
  card.append(summary)
  if (row.routing) {
    const r = row.routing, zh = lang() === 'zh'
    card.append(el('p', { class: 'hint', text: (zh ? '模式：' : 'Mode: ') + ((ROUTE_LABELS[r.mode] || [r.mode, r.mode])[zh ? 0 : 1]) + ' · ' + (zh ? '候选 ' : 'Candidates ') + r.candidates + ' · ' + routeReason(r.reason) }))
    if (r.note) card.append(el('p', { class: 'hint', text: routeReason(r.note) }))
    // Routing trace: who was skipped, who was tried, in the order the router walked them.
    const trace = el('div', { class: 'live-trace' })
    for (const [group, title, cls] of [['skips', zh ? '跳过' : 'Skipped', 'skip'], ['attempts', zh ? '尝试' : 'Tried', 'attempt']]) {
      for (const a of r[group] || []) {
        const tail = []
        if (a.until) tail.push((zh ? '恢复 ' : 'Reset ') + fmtTime(a.until))
        else if (['balance-exhausted', 'model-quota', 'restricted'].includes(a.reason)) tail.push(zh ? '恢复时间未知' : 'Reset unknown')
        trace.append(
          el(
            'div',
            { class: 'live-trace-row ' + cls },
            el('span', { class: 'live-trace-kind', text: title }),
            el('span', { class: 'live-trace-text', text: a.account + ' · ' + routeReason(a.reason) + (a.status ? ' · HTTP ' + a.status : '') + (tail.length ? ' · ' + tail.join(' · ') : '') }),
            el('span', { class: 'live-trace-ms', text: a.durationMs !== undefined ? liveMs(a.durationMs) : '' }),
          ),
        )
      }
    }
    if (trace.childElementCount) card.append(trace)
  }
  return card
}

function routeReason(reason) {
  if (reason === 'channel-rejected') return localText('本次调用渠道被拒绝（11128），未重试', 'Channel rejected for this request (11128); not retried')
  const dispatch = {
    warming: ['新登录账号预热中', 'Sign-in warm-up'], 'same-session': ['沿用会话账号', 'Session affinity'],
    'model-fallback': ['模型备选', 'Model fallback'], 'realm-fallback': ['站点备选', 'Site fallback'],
    'model-not-permitted': ['无该模型的使用权限', 'Model not permitted'], 'model-offline': ['模型已下线', 'Model offline'],
    'unlisted-fallback': ['未确认备选模型可用', 'Fallback unavailable in account catalogue'],
    'paid-fallback': ['未确认备选模型免费', 'Free fallback not verified'],
    'unsupported-content': ['模型不支持请求内容', 'Unsupported request content'],
    'restriction-hold': ['站点暂时受限', 'Site temporarily restricted'], verification: ['需要验证', 'Verification required'],
    'queue-full': ['站点队列已满', 'Site queue full'], 'slow-mode': ['慢速模式', 'Slow mode'],
    'session-unavailable': ['原会话账号不可用', 'Original session account unavailable'],
  }
  if (Object.hasOwn(dispatch, reason)) return localText(...dispatch[reason])
  const names = { 'quota-state-capacity': ['路由限制记录已满，保守暂停', 'Quota state capacity reached; paused conservatively'], 'pool-exhausted': ['可用候选已耗尽', 'Available candidates exhausted'], 'no-candidates': ['没有可用候选', 'No eligible candidates'], 'same-turn': ['同轮保持', 'Same turn'], 'continue-until-unavailable': ['继续用完再换', 'Continue until unavailable'], 'insufficient-data': ['当前账号数据不足', 'Insufficient account data'], 'same-model-no-difference': ['同模型无差异', 'No difference for the same model'], 'balance-exhausted': ['积分耗尽', 'Credit exhausted'], 'balance-empty': ['已知余额为零', 'Known empty balance'], 'balance-reserve': ['余额低于 20 积分预留', 'Balance below the 20-credit reserve'], 'model-quota': ['模型额度耗尽', 'Model quota exhausted'], 'model-quota-reserve': ['额度预留（剩 5%）', 'Quota reserve (5% left)'], 'trial-not-activated': ['试用未激活', 'Trial not activated'], 'rate-limit': ['频率冷却', 'Rate cooldown'], restricted: ['渠道或风控限制', 'Channel/risk restriction'], revoked: ['登录已撤销', 'Sign-in revoked'], authentication: ['鉴权暂不可用', 'Authentication unavailable'], 'model-unavailable': ['模型不可用', 'Model unavailable'], 'context-too-small': ['上下文容量不足', 'Context too small'], disabled: ['已禁用', 'Disabled'], expired: ['登录过期', 'Expired'], 'manual-other': ['未手动选中', 'Not selected manually'], 'already-attempted': ['本请求已尝试', 'Already attempted'], accepted: ['已接收', 'Accepted'], stopped: ['停止重试', 'Stopped'] }
  return (names[reason] || ROUTE_LABELS[reason] || [reason, reason])[lang() === 'zh' ? 0 : 1]
}

// 2. KPI strip computed from the live rows.
function liveKpiSection(rows) {
  const done = rows.filter((r) => r.state === 'done').length
  const failed = rows.filter((r) => r.state === 'failed').length
  const running = rows.filter((r) => r.state === 'running').length
  const settled = done + failed
  const rate = settled ? Math.round((done / settled) * 1000) / 10 + '%' : '—'
  const timed = rows.filter((r) => r.state !== 'running' && liveNum(r.durationMs) !== null)
  const avg = timed.length ? liveMs(timed.reduce((sum, r) => sum + liveNum(r.durationMs), 0) / timed.length) : '—'
  const credits = rows.reduce((sum, r) => sum + (liveNum(r.credits) || 0), 0)
  const share = (part) => (rows.length ? part / rows.length : 0)
  const kpis = [
    { key: 'liveKpiTotal', value: String(rows.length) },
    { key: 'liveKpiSuccess', value: String(done), tone: 'ok', fill: share(done) },
    { key: 'liveKpiFailed', value: String(failed), tone: 'bad', fill: share(failed) },
    { key: 'liveKpiRunning', value: String(running), tone: 'accent', fill: share(running) },
    { key: 'liveKpiRate', value: rate, tone: 'accent', fill: settled ? done / settled : 0 },
    { key: 'liveKpiAvg', value: avg },
    { key: 'liveKpiCredits', value: String(Math.round(credits * 100) / 100) },
  ]
  const grid = el('div', { class: 'live-kpi' })
  for (const kpi of kpis) {
    const kids = [el('span', { class: 'live-kpi-label', text: t(kpi.key) }), el('strong', { class: 'live-kpi-value', text: kpi.value })]
    if (kpi.fill !== undefined) {
      const bar = el('span', { class: 'live-kpi-bar', 'aria-hidden': 'true' })
      if (kpi.fill > 0) {
        const fill = el('span', { class: 'live-kpi-fill ' + (kpi.tone || 'accent') })
        fill.style.width = Math.max(2, Math.round(kpi.fill * 100)) + '%'
        bar.append(fill)
      }
      kids.push(bar)
    }
    grid.append(el('div', { class: 'live-kpi-item' }, kids))
  }
  return grid
}

// Rolling 24-hour request buckets for the live overview chart (index 23 is the current hour).
function liveHourly24(rows, now) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const nowMs = num(now) === null ? Date.now() : now
  const nowHour = new Date(nowMs + 8 * 3600000).getUTCHours()
  const list = []
  for (let i = 0; i < 24; i++) list.push({ hour: (nowHour - 23 + i + 24) % 24, calls: 0, ok: 0, failed: 0, running: 0, credits: 0 })
  for (const r of Array.isArray(rows) ? rows : []) {
    const at = r && num(r.startedAt)
    if (at === null) continue
    const diff = nowMs - at
    if (diff < 0 || diff >= 24 * 3600000) continue
    const idx = 23 - Math.floor(diff / 3600000)
    if (idx < 0 || idx > 23) continue
    const b = list[idx]
    b.calls++
    if (r.state === 'done') { b.ok++; b.credits += num(r.credits) || 0 }
    else if (r.state === 'failed') b.failed++
    else if (r.state === 'running') b.running++
  }
  return list
}

// Calls per model across the live window, sorted by calls.
function liveModelMix(rows) {
  const map = {}
  for (const r of Array.isArray(rows) ? rows : []) {
    const model = String((r && (r.model || r.requestedModel)) || '').trim() || '—'
    const m = map[model] || (map[model] = { model: model, calls: 0, ok: 0, failed: 0 })
    m.calls++
    if (r.state === 'done') m.ok++
    else if (r.state === 'failed') m.failed++
  }
  return Object.keys(map).map((k) => map[k]).sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model))
}

const LIVE_PALETTE = ['var(--wb-c-blue)', 'var(--wb-c-purple)', 'var(--wb-c-teal)', 'var(--wb-c-orange)', 'var(--wb-c-pink)', 'var(--wb-c-yellow)']

// 2b. Overview charts: 24-hour activity bars and a model-mix donut (both from live rows).
function liveOverviewSection(rows) {
  const now = Date.now()
  const hours = liveHourly24(rows, now)
  const max = hours.reduce((m, b) => Math.max(m, b.calls), 0)
  const nowHour = new Date(now + 8 * 3600000).getUTCHours()
  const plot = el('div', { class: 'live-hour-plot', role: 'img', 'aria-label': t('liveHourTitle') })
  for (const b of hours) {
    let stack
    if (b.calls <= 0 || max <= 0) {
      stack = el('span', { class: 'live-hour-stack zero' })
      stack.style.height = '2px'
    } else {
      stack = el('span', { class: 'live-hour-stack' })
      stack.style.height = Math.max(6, Math.round((b.calls / max) * 100)) + '%'
      if (b.running > 0) { const seg = el('span', { class: 'live-hour-seg running' }); seg.style.flex = String(b.running); stack.append(seg) }
      if (b.failed > 0) { const seg = el('span', { class: 'live-hour-seg failed' }); seg.style.flex = String(b.failed); stack.append(seg) }
      if (b.ok > 0) { const seg = el('span', { class: 'live-hour-seg ok' }); seg.style.flex = String(b.ok); stack.append(seg) }
    }
    plot.append(el('span', {
      class: 'live-hour-col' + (b.hour === nowHour ? ' now' : ''),
      title: t('liveHourTip', { h: pad2(b.hour), ok: b.ok, fail: b.failed }),
    }, stack))
  }
  const axis = el('div', { class: 'live-hour-axis', 'aria-hidden': 'true' })
  for (const i of [0, 6, 12, 18, 23]) axis.append(el('span', { text: pad2(hours[i].hour) }))
  const legend = el('div', { class: 'live-chart-legend' },
    el('span', { class: 'live-chart-key' }, el('i', { class: 'live-swatch seg-ok', 'aria-hidden': 'true' }), el('span', { text: t('liveDone') })),
    el('span', { class: 'live-chart-key' }, el('i', { class: 'live-swatch seg-failed', 'aria-hidden': 'true' }), el('span', { text: t('liveFailed') })),
    el('span', { class: 'live-chart-key' }, el('i', { class: 'live-swatch seg-running', 'aria-hidden': 'true' }), el('span', { text: t('liveRunning') })),
  )
  const hourCard = el('section', { class: 'live-card live-chart-card live-hour-card' },
    el('div', { class: 'live-card-head' },
      el('div', { class: 'live-card-title-wrap' }, el('h3', { class: 'live-card-title', text: t('liveHourTitle') }), el('span', { class: 'live-card-sub', text: t('liveChartRows', { n: rows.length }) })),
      legend,
    ),
    plot,
    axis,
  )

  const mix = liveModelMix(rows)
  const mixCard = el('section', { class: 'live-card live-chart-card live-mix-card' },
    el('div', { class: 'live-card-head' },
      el('div', { class: 'live-card-title-wrap' }, el('h3', { class: 'live-card-title', text: t('liveModelMix') }), el('span', { class: 'live-card-sub', text: t('liveChartRows', { n: rows.length }) })),
    ),
  )
  if (!mix.length) {
    mixCard.append(el('p', { class: 'live-empty', text: t('liveModelEmpty') }))
  } else {
    const total = mix.reduce((s, m) => s + m.calls, 0)
    const top = mix.slice(0, 5)
    const restCalls = mix.slice(5).reduce((s, m) => s + m.calls, 0)
    const segments = top.map((m, i) => ({ value: m.calls, color: LIVE_PALETTE[i % LIVE_PALETTE.length] }))
    if (restCalls > 0) segments.push({ value: restCalls, color: 'var(--wb-fg-3)' })
    const r = 44
    const donut = liveSvg('svg', { viewBox: '0 0 120 120', class: 'live-mix-svg', 'aria-hidden': 'true' })
    donut.append(liveSvg('circle', { cx: 60, cy: 60, r: r, fill: 'none', class: 'live-mix-track', 'stroke-width': 13 }))
    let offset = 0
    for (const seg of segments) {
      if (seg.value <= 0 || total <= 0) continue
      const span = (seg.value / total) * 100
      const gap = segments.length > 1 ? Math.min(1.2, span / 3) : 0
      const len = Math.max(0.5, span - gap)
      donut.append(liveSvg('circle', {
        cx: 60, cy: 60, r: r, fill: 'none', stroke: seg.color, 'stroke-width': 13,
        'stroke-dasharray': len + ' ' + (100 - len), 'stroke-dashoffset': -offset, pathLength: 100,
        transform: 'rotate(-90 60 60)',
      }))
      offset += span
    }
    const legendList = el('div', { class: 'live-mix-legend' })
    top.forEach((m, i) => {
      legendList.append(el('div', { class: 'live-mix-row', title: m.model },
        el('span', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:' + LIVE_PALETTE[i % LIVE_PALETTE.length] }),
        el('span', { class: 'live-mix-name', text: m.model }),
        el('span', { class: 'live-mix-count', text: t('liveModelCalls', { n: m.calls }) }),
        el('b', { class: 'live-mix-pct', text: livePct(m.calls, total) + '%' }),
      ))
    })
    if (restCalls > 0) {
      legendList.append(el('div', { class: 'live-mix-row muted' },
        el('span', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:var(--wb-fg-3)' }),
        el('span', { class: 'live-mix-name', text: t('liveModelOther', { n: mix.length - top.length }) }),
        el('span', { class: 'live-mix-count', text: t('liveModelCalls', { n: restCalls }) }),
        el('b', { class: 'live-mix-pct', text: livePct(restCalls, total) + '%' }),
      ))
    }
    mixCard.append(el('div', { class: 'live-mix' },
      el('div', { class: 'live-mix-donut', role: 'img', 'aria-label': t('liveModelMix') },
        donut,
        el('div', { class: 'live-mix-center' }, el('strong', { text: String(total) }), el('span', { text: t('liveKpiTotal') })),
      ),
      legendList,
    ))
  }
  return el('div', { class: 'live-overview' }, hourCard, mixCard)
}

// 3. Stacked timing bar: where the selected request's milliseconds went.
function liveTimingSection(row) {
  const card = el('section', { class: 'live-card live-timing-card' })
  card.append(el('div', { class: 'live-card-head' }, el('h3', { class: 'live-card-title', text: t('liveTimingTitle') })))
  const timing = row ? liveTimingOf(row) : null
  if (!timing) {
    card.append(el('p', { class: 'live-empty', text: t('liveTimingMissing') }))
    return card
  }
  const meta = { prepare: ['liveTimingPrepare', 'var(--focus)'], open: ['liveTimingOpen', 'var(--warning)'], firstByte: ['liveTimingFirstByte', 'var(--attention-dot)'], stream: ['liveTimingStream', 'var(--success)'] }
  const total = timing.total > 0 ? timing.total : 0
  const bar = el('div', { class: 'live-timing-bar', role: 'img', 'aria-label': t('liveTimingTitle') })
  const legend = el('div', { class: 'live-timing-legend' })
  for (const stage of timing.stages) {
    const [key, color] = meta[stage.key]
    const pct = total > 0 ? livePct(stage.ms, total) : 0
    if (stage.ms > 0 || timing.stages.length === 1) {
      const seg = el('span', { class: 'live-timing-seg seg-' + stage.key, title: t(key) + ' ' + liveMs(stage.ms) })
      seg.style.width = pct + '%'
      seg.style.background = color
      bar.append(seg)
    }
    legend.append(el('span', { class: 'live-timing-key' },
      el('i', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:' + color }),
      el('span', { text: t(key) }),
      el('b', { text: liveMs(stage.ms) }),
      el('em', { class: 'live-muted', text: pct + '%' }),
    ))
  }
  card.append(bar, legend)
  // Stage list: prepare / route / upstream connect / first byte / streaming / complete with share bars.
  const list = el('div', { class: 'live-timing-list' })
  const failureStage = timing.failedStage
  const rowsDef = []
  for (const stage of timing.stages) rowsDef.push([stage.key, t(meta[stage.key][0]), stage.ms])
  rowsDef.push(['total', t('liveTimingTotal'), timing.total])
  for (const [key, label, share] of rowsDef) {
    const isTotal = key === 'total'
    const color = isTotal ? 'var(--text-secondary)' : meta[key][1]
    const isFailure = !isTotal && key === failureStage
    const pct = total > 0 ? livePct(Math.max(0, share), total) : 0
    const line = el('div', { class: 'live-timing-row' + (isTotal ? ' total' : '') + (isFailure ? ' failed' : '') },
      el('span', { class: 'live-timing-name' }, isTotal ? null : el('i', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:' + color }), el('span', { text: label }), isFailure ? el('span', { class: 'live-badge danger', text: t('liveTimingFailed') }) : null),
      isTotal ? el('span') : el('span', { class: 'live-timing-track' }, (() => { const inner = el('span', { class: 'live-timing-fill' }); inner.style.width = pct + '%'; inner.style.background = color; return inner })()),
      el('span', { class: 'live-timing-ms', text: liveMs(Math.max(0, share)) + (isTotal ? '' : ' · ' + pct + '%') }),
    )
    list.append(line)
  }
  card.append(list)
  return card
}

// 4. Context window composition: estimated tokens per category, stacked bar + legend.
function liveContextSection(row) {
  const card = el('section', { class: 'live-card live-context-card' })
  const head = el('div', { class: 'live-card-head' }, el('h3', { class: 'live-card-title', text: t('liveContextTitle') }))
  const cache = row && row.usage ? liveNum(row.usage.cached_tokens) : null
  const promptTokens = row && row.usage ? liveNum(row.usage.prompt_tokens) : null
  const cacheNote = el('p', { class: 'live-ctx-note', text: (lang() === 'zh' ? '输入缓存命中：' : 'Input cache hit: ') + (cache !== null ? cache + (promptTokens > 0 ? ' / ' + promptTokens + ' · ' + livePct(cache, promptTokens) + '%' : '') : row && row.cacheObserved ? (lang() === 'zh' ? '未返回' : 'Not returned') : (lang() === 'zh' ? '旧记录未保留 / 未知' : 'Legacy record / unknown')) })
  const ctx = row && row.context && typeof row.context === 'object' ? row.context : null
  const parts = ctx ? [['system', 'liveCtxSystem', 'var(--focus)'], ['tools', 'liveCtxTools', '#8b5cf6'], ['toolResults', 'liveCtxToolResults', 'var(--attention-dot)'], ['conversation', 'liveCtxConversation', 'var(--success)']] : []
  const total = ctx ? ['system', 'tools', 'toolResults', 'conversation'].reduce((sum, k) => sum + (liveNum(ctx[k]) || 0), 0) || liveNum(ctx.total) || 0 : 0
  if (!ctx || !total) {
    head.append(el('span', { class: 'live-badge', text: t('liveCtxEstimated') }))
    card.append(head, cacheNote, el('p', { class: 'live-empty', text: t('liveCtxEmpty') }))
    return card
  }
  const prompt = row.usage && liveNum(row.usage.prompt_tokens) !== null ? row.usage.prompt_tokens : null
  head.append(el('span', { class: 'live-badge accent', text: t('liveCtxEstimated') }))
  card.append(head, cacheNote)
  const totalLine = el('div', { class: 'live-ctx-total' },
    el('strong', { text: '≈ ' + liveTokenText(total) + ' token' }),
    el('span', { class: 'live-muted', text: t('liveCtxMeta', { messages: liveNum(ctx.messageCount) || 0, tools: liveNum(ctx.toolCount) || 0 }) }),
  )
  card.append(totalLine)
  const bar = el('div', { class: 'live-ctx-bar', role: 'img', 'aria-label': t('liveContextTitle') })
  const legend = el('div', { class: 'live-ctx-legend' })
  for (const [key, labelKey, color] of parts) {
    const value = liveNum(ctx[key]) || 0
    const pct = livePct(value, total)
    if (value > 0) {
      const seg = el('span', { class: 'live-ctx-seg', title: t(labelKey) + ' ≈ ' + value + ' token' })
      seg.style.width = pct + '%'
      seg.style.background = color
      bar.append(seg)
    }
    legend.append(el('span', { class: 'live-ctx-key' },
      el('i', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:' + color }),
      el('span', { class: 'live-ctx-key-name', text: t(labelKey) }),
      el('b', { text: '≈' + liveTokenText(value) }),
      el('em', { class: 'live-muted', text: pct + '%' }),
    ))
  }
  card.append(bar, legend)
  if (prompt !== null) {
    const diff = total > 0 ? Math.round((Math.abs(prompt - total) / Math.max(prompt, total)) * 100) : 0
    card.append(el('p', { class: 'live-ctx-note', text: t('liveCtxUpstream') + '：' + prompt + ' · ' + t('liveCtxEstimated') + ' ' + liveTokenText(total) + (diff ? ' (±' + diff + '%)' : '') }))
  }
  card.append(el('p', { class: 'live-ctx-note', text: t('liveCtxPrivacy') }))
  return card
}

// Live tab setting: how many recent records to keep (50–2000, default 200). Applies and
// persists at once through live.limit; the server trims the in-memory rows and storage.
function liveLimitSetting() {
  const snap = state.snap || {}
  const current = Number(snap.liveLimit || (snap.settings && snap.settings.liveLimit) || 200)
  if (!state.liveLimitDirty) state.liveLimitDraft = String(current)
  const input = el('input', { class: 'input live-limit-input', id: 'live-limit-input', type: 'number', min: '50', max: '2000', step: '50', value: state.liveLimitDraft, 'aria-label': t('liveLimitLabel'), inputmode: 'numeric' })
  const validDraft = () => {
    const raw = String(state.liveLimitDraft).trim()
    const n = Number(raw)
    return /^\d+$/.test(raw) && n >= 50 && n <= 2000
  }
  const applyBtn = el('button', { class: 'btn small primary', type: 'button', disabled: !validDraft() || !state.liveLimitDirty, text: t('liveLimitApply') })
  const apply = () => {
    if (!validDraft()) { showToast(t('liveLimitRange', { min: 50, max: 2000 }), 'error'); return }
    const n = Number(String(state.liveLimitDraft).trim())
    postDraft({ type: 'live.limit', limit: n }, state.liveLimitDraft)
    renderLive(document.getElementById('panel-live'))
  }
  applyBtn.addEventListener('click', apply)
  input.addEventListener('input', () => {
    state.liveLimitDraft = input.value
    state.liveLimitDirty = true
    applyBtn.disabled = !validDraft()
  })
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); apply() } })
  return el('section', { class: 'live-card live-limit-card' },
    el('div', { class: 'live-limit-row' },
      el('label', { class: 'live-limit-label', for: 'live-limit-input', text: t('liveLimitLabel') }),
      el('div', { class: 'live-limit-control' },
        input,
        el('span', { class: 'live-limit-unit', text: t('liveLimitUnit') }),
        applyBtn,
      ),
    ),
    el('p', { class: 'hint', text: t('liveLimitHint', { min: 50, max: 2000 }) }),
  )
}

// ---- render: usage (today's credits by account and by model) -----------------
// Everything comes from snapshot.usage / live.usage (server wbUsageReport): account rows,
// model rows (chat + image / video / tts / asr / embedding), kind rows with call counts and
// tokens, HTTP vs MCP sources and a 14-day history strip. Bars are pure CSS on the theme
// tokens; no data = clear empty state, no invented numbers.

function usageCreditsText(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return '0'
  return String(Math.round(n * 100) / 100)
}

function usageKindLabel(kind) {
  const map = { chat: 'usageKindChat', image: 'usageKindImage', video: 'usageKindVideo', tts: 'usageKindTts', asr: 'usageKindAsr', embedding: 'usageKindEmbedding', messages: 'usageKindMessages', responses: 'usageKindResponses' }
  return map[kind] ? t(map[kind]) : String(kind || '—')
}

function usageBarList(rows, opts) {
  const options = opts || {}
  const list = el('div', { class: 'usage-bars' })
  const max = rows.reduce((m, r) => Math.max(m, Number(r.credits) || 0), 0)
  const shown = rows.slice(0, options.limit || 12)
  for (const row of shown) {
    const name = options.name(row)
    const credits = Number(row.credits) || 0
    const pct = max > 0 ? Math.max(credits > 0 ? 3 : 0, Math.round((credits / max) * 100)) : 0
    const fill = el('span', { class: 'usage-bar-fill' + (credits > 0 ? '' : ' zero') })
    fill.style.width = pct + '%'
    const meta = []
    meta.push(el('span', { class: 'usage-bar-num', text: t('usageCreditsUnit', { n: usageCreditsText(credits) }) }))
    if (Number(row.estimated) > 0) meta.push(el('span', { class: 'usage-est', text: t('usageEstTag'), title: t('usageEstimated', { n: usageCreditsText(row.estimated) }) }))
    meta.push(el('span', { class: 'usage-bar-calls', text: t('usageCallsUnit', { n: Number(row.calls) || 0 }) }))
    if (options.tokens && Number(row.tokens) > 0) meta.push(el('span', { class: 'usage-bar-calls', text: t('usageTokensUnit', { n: row.tokens }) }))
    const tag = options.tag ? options.tag(row) : ''
    const titleBits = [name, t('usageCreditsUnit', { n: usageCreditsText(credits) }), t('usageCallsUnit', { n: Number(row.calls) || 0 })]
    if (credits <= 0 && Number(row.calls) > 0) titleBits.push(t('usageNoCredits'))
    if (options.tokens && Number(row.tokens) > 0) titleBits.push(t('usageTokensUnit', { n: row.tokens }))
    list.append(el('div', { class: 'usage-bar-row', title: titleBits.join(' · ') },
      el('div', { class: 'usage-bar-head' },
        el('span', { class: 'usage-bar-name', text: name }),
        tag ? el('span', { class: 'usage-tag' + (tag.media ? ' media' : ''), text: tag.text }) : null,
        el('span', { class: 'usage-bar-meta' }, meta),
      ),
      el('span', { class: 'usage-bar-track', 'aria-hidden': 'true' }, fill),
    ))
  }
  if (rows.length > shown.length) list.append(el('p', { class: 'hint', text: '+' + (rows.length - shown.length) }))
  return list
}

function usageHistory(u) {
  const hist = Array.isArray(u?.history) ? u.history : []
  if (!hist.length || (hist.length === 1 && hist[0].day === u.day)) return null
  const max = hist.reduce((m, d) => Math.max(m, Number(d.total) || 0), 0)
  const strip = el('div', { class: 'usage-history', role: 'img', 'aria-label': t('usageHistoryTitle', { n: hist.length }) })
  for (const d of hist) {
    const v = Number(d.total) || 0
    const bar = el('span', { class: 'usage-history-bar' + (d.day === u.day ? ' now' : '') })
    bar.style.height = v > 0 && max > 0 ? Math.max(8, Math.round((v / max) * 100)) + '%' : '2px'
    strip.append(el('span', { class: 'usage-history-col', title: d.day + ' · ' + usageCreditsText(v) + ' · ' + t('usageCallsUnit', { n: Number(d.count) || 0 }) }, bar))
  }
  return el('section', { class: 'card usage-card' }, el('h3', { class: 'section-title', text: t('usageHistoryTitle', { n: hist.length }) }), strip)
}

function renderUsage(panel) {
  if (!panel) return
  const snap = state.snap
  const u = snap && snap.usage && typeof snap.usage === 'object' ? snap.usage : null
  const kids = []
  const head = el('div', { class: 'section-head' },
    el('h2', { class: 'section-title', text: t('usageTabTitle') }),
    u && u.day ? el('span', { class: 'usage-day', text: u.day }) : null,
  )
  kids.push(head)
  kids.push(el('p', { class: 'hint', text: t('usageTabHint') }))
  const accounts = (u && Array.isArray(u.accounts) ? u.accounts : []).slice()
  const models = (u && Array.isArray(u.models) ? u.models : []).slice()
  const kinds = (u && Array.isArray(u.kinds) ? u.kinds : []).slice()
  const callsTotal = u ? Number(u.callsTotal) || 0 : 0
  const history = usageHistory(u)
  const sources = u?.sources || {}
  const httpSrc = sources.http || {}, mcpSrc = sources.mcp || {}
  const srcTotal = (Number(httpSrc.calls) || 0) + (Number(mcpSrc.calls) || 0)
  const srcCredits = (Number(httpSrc.credits) || 0) + (Number(mcpSrc.credits) || 0)
  if (!u || (!callsTotal && !(Number(u.total) > 0) && !accounts.length && !models.length && !kinds.length && !srcTotal && !srcCredits)) {
    kids.push(el('div', { class: 'card usage-empty' },
      el('span', { class: 'empty-icon' }, icon('chart', 20)),
      el('div', { class: 'empty-title', text: t('usageNoData') }),
      el('div', { class: 'empty-desc', text: t('usageNoDataDesc') }),
    ))
    if (history) kids.push(history)
    panel.replaceChildren.apply(panel, kids)
    return
  }
  const est = Number(u.estimated) || 0
  const total = Number(u.total) || 0
  kids.push(el('div', { class: 'stats stats-4 usage-stats' },
    statCard(t('usageTotalCredits'), usageCreditsText(total), [est > 0 ? el('div', { class: 'stat-sub', text: t('usageEstimated', { n: usageCreditsText(est) }) }) : null]),
    statCard(t('usageTotalCalls'), String(callsTotal), [kinds.length ? el('div', { class: 'stat-sub', text: kinds.slice(0, 3).map((k) => usageKindLabel(k.kind) + ' ' + (Number(k.calls) || 0)).join(' · ') }) : null]),
    statCard(t('usageMediaCredits'), usageCreditsText(Number(u.mediaCredits) || 0), [el('div', { class: 'stat-sub', text: t('usageMediaCalls') + ' ' + (Number(u.mediaCalls) || 0) })]),
    statCard(t('usageTotalTokens'), String(Number(u.tokensTotal) || 0), []),
  ))
  // Sources: HTTP vs MCP (credits + calls).
  if (srcTotal || srcCredits) {
    const bar = srcTotal ? statBar([['accent', httpSrc.calls / srcTotal], ['ok', mcpSrc.calls / srcTotal]])
      : statBar([['accent', httpSrc.credits / srcCredits], ['ok', mcpSrc.credits / srcCredits]])
    kids.push(el('div', { class: 'card usage-source' },
      el('div', { class: 'usage-source-head', text: t('usageSourceTitle') }),
      bar,
      el('div', { class: 'usage-source-legend' },
        el('span', { class: 'usage-source-key' }, el('i', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:var(--wb-accent)' }), el('span', { text: t('usageSourceHttp') + ' · ' + t('usageCallsUnit', { n: Number(httpSrc.calls) || 0 }) + ' · ' + t('usageCreditsUnit', { n: usageCreditsText(httpSrc.credits) }) })),
        el('span', { class: 'usage-source-key' }, el('i', { class: 'live-swatch', 'aria-hidden': 'true', style: 'background:var(--wb-ok)' }), el('span', { text: t('usageSourceMcp') + ' · ' + t('usageCallsUnit', { n: Number(mcpSrc.calls) || 0 }) + ' · ' + t('usageCreditsUnit', { n: usageCreditsText(mcpSrc.credits) }) })),
      ),
    ))
  }
  // Two bar charts side by side (stack on narrow widths).
  const grid = el('div', { class: 'usage-grid' })
  grid.append(el('section', { class: 'card usage-card' },
    el('h3', { class: 'section-title', text: t('usageAccountsTitle') + ' · ' + accounts.length }),
    accounts.length ? usageBarList(accounts, { name: (r) => r.name || '—' }) : el('p', { class: 'hint', text: t('usageNoData') }),
  ))
  grid.append(el('section', { class: 'card usage-card' },
    el('h3', { class: 'section-title', text: t('usageModelsTitle') + ' · ' + models.length }),
    models.length ? usageBarList(models, {
      name: (r) => r.model || '—',
      tokens: true,
      tag: (r) => ({ text: r.media ? t('usageModelMedia') + ' · ' + usageKindLabel(r.kind) : usageKindLabel(r.kind), media: !!r.media }),
    }) : el('p', { class: 'hint', text: t('usageNoData') }),
  ))
  kids.push(grid)
  // Kinds table (chat / image / video / tts / asr / embedding / messages / responses).
  if (kinds.length) {
    const table = el('table', { class: 'usage-kinds' },
      el('thead', null, el('tr', null, el('th', { text: t('usageKindsTitle') }), el('th', { text: t('usageTotalCredits') }), el('th', { text: t('usageTotalCalls') }), el('th', { text: t('usageTotalTokens') }))),
      el('tbody', null, ...kinds.map((k) => el('tr', null,
        el('td', null, el('span', { class: 'usage-kind-name', text: usageKindLabel(k.kind) })),
        el('td', { class: 'mono', text: usageCreditsText(k.credits) }),
        el('td', { class: 'mono', text: String(Number(k.calls) || 0) }),
        el('td', { class: 'mono', text: String(Number(k.tokens) || 0) }),
      ))),
    )
    grid.append(el('section', { class: 'card usage-card' }, table))
  }
  if (history) grid.append(history)
  panel.replaceChildren.apply(panel, kids)
}

function renderLive(panel) {
  const rows = state.snap.live || []
  const shown = rows.filter((r) => state.liveFilter === 'all' || r.state === state.liveFilter)
  const newest = latestRequest(shown)
  const selected = liveSelectedRow(shown, newest)
  const previous = panel.querySelector('.live-list')
  const scroll = previous?.getAttribute('data-filter') === state.liveFilter ? previous.scrollTop : 0
  const focusKey = document.activeElement?.getAttribute('data-live-focus')
  const elapsed = (r) => el('span', { class: 'live-duration', 'data-live-id': r.id, text: liveDuration(r) })
  const route = (r) => [r.model || r.requestedModel || '—', r.site ? t(r.site === 'workbuddy-ai' ? 'liveIntl' : 'liveChina') : t('livePending'), r.accountName || '—'].join(' → ')
  const kids = []
  kids.push(liveLimitSetting())
  // Dashboard KPIs and charts first; the selected request's route / timing / context follow.
  kids.push(liveKpiSection(rows))
  kids.push(liveOverviewSection(rows))
  const controls = el('div', { class: 'btn-row live-controls' })
  const filters = el('div', { class: 'seg', role: 'group', 'aria-label': t('liveStatus') })
  for (const [id, key] of [['all', 'liveAll'], ['done', 'liveDone'], ['failed', 'liveFailed'], ['running', 'liveRunning']]) {
    filters.append(el('button', { class: 'btn small ' + (state.liveFilter === id ? 'primary' : 'ghost'), type: 'button', 'data-live-focus': id, 'aria-pressed': state.liveFilter === id ? 'true' : 'false', text: t(key), on: { click: () => { state.liveFilter = id; renderLive(panel) } } }))
  }
  controls.append(filters)
  controls.append(el('button', { class: 'btn small' + (state.liveFollowing ? ' primary' : ''), type: 'button', text: lang() === 'zh' ? (state.liveFollowing ? '实时 · 跟随最新' : '恢复实时跟随') : (state.liveFollowing ? 'Live · Following' : 'Follow latest'), 'data-live-focus': 'follow', 'aria-pressed': String(state.liveFollowing), on: { click: () => { state.liveFollowing = true; state.liveSelected = ''; renderLive(panel) } } }))
  controls.append(el('button', { class: 'btn small ghost', type: 'button', text: t('liveClear'), disabled: !rows.length, on: { click: () => { state.liveSelected = ''; state.liveFollowing = true; post({ type: 'live.clear' }) } } }))
  const list = el('div', { class: 'live-list', 'data-filter': state.liveFilter })
  const history = el('section', { class: 'live-card history-card' },
    el('div', { class: 'live-card-head' }, el('h3', { class: 'live-card-title', text: t('liveTotal') }),
      el('span', { class: 'live-card-sub', text: String(shown.length) })), controls, list)
  kids.push(history)
  if (!shown.length) list.append(el('div', { class: 'note', text: t('liveEmpty') }))
  for (const row of shown) {
    const statusKey = row.state === 'running' ? 'liveRunning' : row.status === 429 ? 'liveLimited' : row.status === 401 ? 'liveExpired' : row.state === 'done' ? 'liveDone' : 'liveFailed'
    const stage = liveStageLabel(row)
    const usage = row.usage || {}
    const result = [row.status ? 'HTTP ' + row.status : '', stage, row.error].filter(Boolean).join(' · ')
    const tokens = t('liveTokens') + '：' + [usage.prompt_tokens, usage.completion_tokens, usage.total_tokens].map((n) => n === undefined ? '—' : n).join(' / ')
    const credits = row.credits === undefined ? t('liveNoCredits') : t('liveCredits') + '：' + row.credits + ' · ' + t(row.creditSource === 'balance-delta' ? 'liveDelta' : 'liveUpstream')
    const cell = (cls, text, title = text) => el('span', { class: cls, text, title })
    const active = selected === row
    const entry = el('button', {
      type: 'button', class: 'live-entry ' + row.state + (row.status === 429 ? ' limited' : '') + (row.status === 401 ? ' expired' : ''),
      'aria-pressed': String(active), 'aria-controls': 'request-detail', 'data-live-focus': 'row-' + row.id,
      on: { click: () => {
        state.liveFollowing = row === newest
        state.liveSelected = row.id
        renderLive(panel)
      } },
    },
    el('span', { class: 'record-copy' },
      cell('live-model', (row.kind && row.kind !== 'chat' ? '[' + row.kind + '] ' : '') + (row.model || row.requestedModel || '—')),
      cell('live-route', [row.accountName, row.site ? t(row.site === 'workbuddy-ai' ? 'liveIntl' : 'liveChina') : t('livePending'), new Date(row.startedAt).toLocaleTimeString(lang(), { hour12: false })].filter(Boolean).join(' · ')),
      cell('live-result', result),
      cell('live-usage', '↑' + (usage.prompt_tokens ?? '—') + ' ↓' + (usage.completion_tokens ?? '—'), tokens)),
    el('span', { class: 'record-side' }, cell('record-state', t(statusKey)), elapsed(row),
      cell('live-credit', row.credits === undefined ? '—' : row.credits + ' ' + t('liveCredits'), credits)))
    list.append(entry)
    if (!active) continue
    const body = el('div', { class: 'live-detail' })
    for (const text of [row.id + ' · ' + (row.path || ''), route(row),
      t('liveModel') + '：' + (row.requestedModel || '—') + (row.model && row.model !== row.requestedModel ? ' → ' + row.model : ''),
      t('liveSummary') + '：' + [row.messages ?? 0, row.tools ?? 0, row.maxTokens ?? '—'].join(' / ') + ' · stream: ' + String(row.stream),
      'UID: …' + (row.uidTail || '—') + ' · ' + stage,
      new Date(row.startedAt).toLocaleString(lang()) + ' → ' + t('liveEnded') + '：' + (row.endedAt ? new Date(row.endedAt).toLocaleString(lang()) : '—'),
      result, tokens, credits]) body.append(el('p', { text }))
    kids.push(el('section', { class: 'live-card request-detail', id: 'request-detail', 'aria-label': t('liveDetails') },
      el('h3', { class: 'live-card-title', text: t('liveDetails') }), body))
  }
  kids.push(liveRouteSection(selected), liveTimingSection(selected), liveContextSection(selected))
  panel.replaceChildren(...kids)
  list.scrollTop = scroll
  if (focusKey) {
    const target = Array.from(panel.querySelectorAll('[data-live-focus]')).find((node) => node.getAttribute('data-live-focus') === focusKey)
    target?.focus({ preventScroll: true })
  }
}

function renderBoot() {
  renderHeader()
  renderTabs()
  if (state.tab === 'live') panelGate.requestLivePoll()
  const target = document.getElementById('panel-' + state.tab)
  target.replaceChildren(el('div', { class: 'boot-skeleton', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'boot-skeleton-bar' }), el('span', { class: 'boot-skeleton-bar short' }),
    el('span', { class: 'boot-skeleton-text', text: t('bootLoading') })))
}

function render() {
  if (!state.snap || panelGate.isHidden()) return
  renderHeader()
  renderTabs()
  renderJobBanner()
  // An authorization may finish while Tasks is already open. Refresh once for
  // the new set of accounts, without replaying the read on every snapshot.
  if (state.tab === 'tasks' && !taskBusy()) {
    const members = state.snap.accounts.filter(domesticPersonal).map(a => a.id).sort().join(',')
    if (members !== state.taskMembers) {
      state.taskMembers = members
      requestTasks(state.snap.accounts)
    }
  }
  const panels = { accounts: renderAccounts, usage: renderUsage, tasks: renderTaskCenter, provider: renderProvider, routing: renderRoutingCenter, settings: renderSettings, log: renderLog, live: renderLive }
  const panel = document.getElementById('panel-' + state.tab)
  const focused = document.activeElement
  const keepFocus = focused?.id && panel.contains(focused)
  const caret = keepFocus && focused.selectionStart
  panels[state.tab](panel)
  if (keepFocus) {
    const field = document.getElementById(focused.id)
    field?.focus({ preventScroll: true })
    if (field && typeof caret === 'number') field.setSelectionRange(caret, focused.selectionEnd)
  }
}

function updateLiveDurations() {
  if (!state.snap) return
  for (const node of document.querySelectorAll('.live-duration')) {
    const row = state.snap.live.find((r) => r.id === node.dataset.liveId)
    if (row) node.textContent = liveDuration(row)
  }
}

// Message-driven renders go through the gate: bursts coalesce into one update, and
// nothing runs while the page is hidden (the pending update applies on restore).
function markPanelDirty(kinds) {
  for (const kind of kinds) if (kind in state.dirty) state.dirty[kind] = true
  panelGate.push(applyPanelDirty)
}

function applyPanelDirty() {
  if (!state.snap || panelGate.isHidden()) return
  const dirty = state.dirty
  state.dirty = { full: false, live: false, accounts: false, durations: false, usage: false, routing: false }
  if (dirty.full) {
    render()
    return
  }
  if (dirty.durations && state.tab === 'live') updateLiveDurations()
  if (dirty.routing && state.tab === 'routing') document.getElementById('route-overview')?.replaceWith(routeOverview())
  if (dirty.accounts && state.tab === 'accounts') renderAccounts(document.getElementById('panel-accounts'))
  if (dirty.usage && state.tab === 'usage') renderUsage(document.getElementById('panel-usage'))
  if (dirty.live && state.tab === 'live') renderLive(document.getElementById('panel-live'))
}

// ---- login polling ---------------------------------------------------------

const LOGIN_STALE_MS = 60000
let pollTimer = null
function syncPolling() {
  if (!loginBusy() || panelGate.isHidden()) {
    if (pollTimer !== null) clearInterval(pollTimer)
    pollTimer = null
  } else if (pollTimer === null) {
    pollTimer = setInterval(() => {
      if (panelGate.isHidden()) return
      const now = Date.now()
      if (state.startingLogin && now - state.startingLogin.startAt >= LOGIN_STALE_MS) {
        state.startingLogin = null
        state.loginNotice = 'loginFailed'
        syncPolling()
        markPanelDirty(['accounts'])
      }
      for (const login of state.logins.values()) {
        for (const action of ['open', 'cancel', 'link', 'copy']) {
          if (login[action] && now - login[action + 'At'] >= LOGIN_STALE_MS) {
            login[action] = null
            if (action === 'copy') login.copyStatus = 'failed'
            if (action === 'open') login.error = 'pendingHintClosed'
            if (action === 'cancel') { login.error = 'loginCancelFailed'; login.linkRequested = false }
            markPanelDirty(['accounts'])
          }
        }
        sendLoginRequest(login, 'poll')
      }
    }, 1500)
  }
}

function rememberLogin({ id, site, accountId, createdAt, expiresAt }) {
  const active = state.logins.get(id)
  if (active && !(createdAt > active.createdAt)) return active
  if (active) {
    if (active.expiryTimer) clearTimeout(active.expiryTimer)
    clearLoginLink(active)
  }
  const login = { id, site, createdAt, accountId, expiresAt }
  state.logins.set(id, login)
  if (Number.isFinite(expiresAt)) login.expiryTimer = setTimeout(() => {
    if (state.logins.get(id) !== login) return
    finishLogin(login, { type: 'login.expired' })
    markPanelDirty(['accounts'])
  }, Math.max(0, expiresAt - Date.now()))
  return login
}

function clearLoginLink(login) {
  login.url = ''
  login.copyStatus = ''
  login.copy = login.link = null
  if (!panelGate.isHidden()) document.getElementById('login-url-' + login.id)?.remove()
}

function closeLogin(id) {
  const login = state.logins.get(id)
  if (login) {
    clearLoginLink(login)
    if (login.expiryTimer) clearTimeout(login.expiryTimer)
  }
  state.logins.delete(id)
  state.closedLogins.add(id)
  if (state.closedLogins.size > 100) state.closedLogins.delete(state.closedLogins.values().next().value)
}

function syncLogins(logins, now) {
  if (now < state.loginSnapshotAt) return
  state.loginSnapshotAt = now
  const ids = new Set(logins.filter(l => !state.closedLogins.has(l.id)).map(l => rememberLogin(l).id))
  for (const [id, login] of state.logins) {
    if (!ids.has(id) && !(now < login.createdAt)) closeLogin(id)
  }
  if (ids.size) state.confirmRemove = ''
  syncPolling()
}

// Keep the owner for late errors and snapshots too. Only the current request may release its slot.
function postLogin(login, action, fields) {
  const requestId = ++state.draftSequence
  login[action] = requestId
  login[action + 'At'] = Date.now()
  state.loginRequests.set(requestId, { login, action, generation: state.loginGeneration })
  if (state.loginRequests.size > 128) state.loginRequests.delete(state.loginRequests.keys().next().value)
  post({ type: 'login.' + action, requestId, ...fields })
}

function sendLoginRequest(login, action) {
  if (state.logins.get(login.id) !== login || login.cancel || panelGate.isHidden() || login.expiresAt <= Date.now()) return
  if (login[action] && (action !== 'poll' || Date.now() - login.pollAt < LOGIN_STALE_MS)) return
  if (action === 'copy' && !login.url) return
  if (action === 'cancel') { login.open = null; login.poll = null; clearLoginLink(login) }
  postLogin(login, action, { id: login.id })
  if (action !== 'poll') render()
}

function finishLogin(login, msg) {
  closeLogin(login.id)
  syncPolling()
  if (msg.type === 'login.expired') state.loginNotice = 'loginExpired'
  else if (msg.type === 'login.gone') state.loginNotice = 'loginEnded'
  else if (msg.type !== 'login.done' || !msg.account?.id) state.loginNotice = 'loginFailed'
  else if ((login.accountId && msg.account.id !== login.accountId) || msg.account.site !== login.site) {
    state.loginNotice = 'loginMismatch'
  } else if (needsLogin(msg.account)) {
    state.loginNotice = 'loginFailed'
  } else if (!panelGate.isHidden()) {
    if (msg.account.expired) showToast(t('awaitingRenewal'))
    else showToast(t('loginDone', { name: msg.account.name || 'WorkBuddy' }), 'ok')
  }
}

function loginReply(msg) {
  const request = state.loginRequests.get(msg.requestId)
  if (!request) return msg.type.startsWith('login.')
  const { login, action, generation } = request
  if (generation !== state.loginGeneration) return true
  const owner = action === 'start' ? state.startingLogin : state.logins.get(login.id)
  const current = login === owner && login[action] === msg.requestId
  if (msg.type === 'snapshot') {
    // A cancellation is acknowledged by a snapshot without this login.
    if (current && action === 'cancel') {
      login.cancel = null
      if (msg.data.logins?.some(l => l.id === login.id)) { login.error = 'loginCancelFailed'; login.linkRequested = false }
      else closeLogin(login.id)
    } else if (!request.snapshot) return true
    request.snapshot = false
    return false
  }
  if (!current || (msg.id && msg.id !== login.id)) return true
  if (login.expiresAt <= Date.now()) return true
  login[action] = null
  if (action === 'start') {
    state.startingLogin = null
    if (msg.type === 'login.gone') {
      request.snapshot = true
      state.loginNotice = 'loginEnded'
    } else if (msg.type !== 'login.started' || !msg.login?.id || msg.login.site !== login.site || (msg.login.accountId && msg.login.accountId !== login.accountId)) state.loginNotice = 'loginFailed'
    else {
      request.snapshot = true
      state.closedLogins.delete(msg.login.id)
      const active = rememberLogin(msg.login)
      active.accountId = login.accountId || active.accountId
      active.error = msg.opened === false ? 'pendingHintClosed' : ''
      active.link = null
      active.otherPanel = msg.otherPanel === true
      active.url = loginAddress(msg.login.url, active.site)
      active.linkRequested = !!msg.login.url
      active.copyStatus = msg.copied === true ? 'auto' : msg.copied === false ? 'autoFailed' : ''
    }
    syncPolling()
  } else if (action === 'cancel') {
    login.error = 'loginCancelFailed'
    login.linkRequested = false
  } else if (action === 'link') {
    login.otherPanel = msg.otherPanel === true
    login.url = msg.type === 'login.link' && msg.id === login.id ? loginAddress(msg.url, login.site) : ''
  } else if (action === 'copy') {
    login.copyStatus = msg.type === 'login.copied' && msg.id === login.id && msg.copied === true ? 'copied' : 'failed'
  } else if (action === 'open') {
    login.error = msg.type === 'error' ? 'pendingHintClosed' : ''
  } else {
    request.snapshot = msg.type !== 'login.pending'
    if (msg.type === 'login.pending') {
      state.loginRequests.delete(msg.requestId)
      if (login.error !== 'loginRetrying') return true
      login.error = ''
    } else if (msg.type === 'error' || (msg.type === 'login.error' && msg.retryable)) {
      login.error = 'loginRetrying'
    } else finishLogin(login, msg)
  }
  markPanelDirty(['accounts'])
  return true
}

// ---- messages from the script ---------------------------------------------

kettu.onMessage((msg) => {
  if (typeof msg?.type !== 'string') return
  if (backupReply(msg)) return
  if (batchReply(msg)) return
  if (state.overviewReads.delete(msg.requestId)) {
    const { tab, id } = state.overview
    const key = tab === 'routing' ? 'routingCenter' : 'log'
    if (msg.type === 'snapshot' && msg.requestId === id && state.snap && tab === state.tab &&
      JSON.stringify(state.snap[key]) !== JSON.stringify(msg.data[key])) {
      state.snap[key] = msg.data[key]
      markPanelDirty([tab === 'routing' ? 'routing' : 'full'])
    }
    return
  }
  if (msg.type === 'routing.preview' || (msg.type === 'error' && msg.requestId && msg.requestId === state.routePreview.requestId)) {
    const preview = state.routePreview
    if (!preview.requestId || preview.requestId !== msg.requestId) return
    preview.requestId = null
    preview.error = msg.type === 'error' || !Array.isArray(msg.data?.steps) || !Array.isArray(msg.data?.candidates)
    preview.result = preview.error ? null : msg.data
    if (state.tab === 'routing') markPanelDirty(['full'])
    return
  }
  if (loginReply(msg)) return
  if (msg.type === 'snapshot' || msg.type === 'error') {
    for (const [id, edit] of state.tagEdits) {
      if (!msg.requestId || msg.requestId !== edit.requestId) continue
      edit.requestId = null
      if (msg.type === 'error') {
        edit.error = true
        markPanelDirty(['accounts'])
        return
      }
      if (edit.sent === edit.value) state.tagEdits.delete(id)
    }
    for (const [id, request] of state.togglingRouting) {
      if (request === msg.requestId) state.togglingRouting.delete(id)
    }
  }
  const hidden = panelGate.isHidden()
  switch (msg.type) {
    case 'live': {
      finishDraft(msg)
      if (state.snap) {
        const nextCredits = msg.creditUsage && typeof msg.creditUsage === 'object' ? msg.creditUsage : null
        const creditsChanged = nextCredits && JSON.stringify(state.snap.creditUsage) !== JSON.stringify(nextCredits)
        if (nextCredits) state.snap.creditUsage = nextCredits
        const nextUsage = msg.usage && typeof msg.usage === 'object' ? msg.usage : null
        const usageChanged = !!(nextUsage && JSON.stringify(state.snap.usage || null) !== JSON.stringify(nextUsage))
        if (nextUsage) state.snap.usage = nextUsage
        if (typeof msg.liveLimit === 'number') state.snap.liveLimit = msg.liveLimit
        const rawRows = Array.isArray(msg.rows) ? msg.rows : []
        const liveRows = state.snap.liveLimit && rawRows.length > state.snap.liveLimit ? rawRows.slice(0, state.snap.liveLimit) : rawRows
        const sameRows = Number.isSafeInteger(msg.revision)
          ? state.liveRevision === msg.revision
          : JSON.stringify(state.snap.live) === JSON.stringify(liveRows)
        state.liveRevision = Number.isSafeInteger(msg.revision) ? msg.revision : null
        if (!sameRows) state.snap.live = liveRows
        // A live push (broadcast or poll reply) settles any in-flight live poll without locking it.
        panelGate.liveReceived()
        if (state.tab === 'live') {
          if (hidden) panelGate.markRefresh()
          markPanelDirty([sameRows ? 'durations' : 'live'])
        } else if (state.tab === 'accounts' && creditsChanged) markPanelDirty(['accounts'])
        else if (state.tab === 'usage' && usageChanged) markPanelDirty(['usage'])
      }
      break
    }
    case 'snapshot': {
      if (msg.saved === 'tasks.refresh' && state.taskRequest?.requestId === msg.requestId) state.taskRequest = null
      const { logins = [], ...data } = msg.data
      state.snap = data
      if (!data.log?.length && state.clearingLog) { state.logRead.clear(); state.logFilter = '' }
      for (const id of state.tagEdits.keys()) if (!data.accounts.some(a => a.id === id)) state.tagEdits.delete(id)
      if (!data.accounts.length) { state.filters.clear(); state.filterField = ''; state.filterQuery = '' }
      syncLogins(logins, data.now)
      if (!data.accounts.some(a => a.id === state.removing)) state.removing = ''
      if (!data.accounts.some(a => a.id === state.confirmRemove)) state.confirmRemove = ''
      state.liveRevision = null
      finishDraft(msg)
      state.refreshingSite = ''
      const lim = msg.data && msg.data.settings ? msg.data.settings.liveLimit : undefined
      if (!state.liveLimitDirty && lim !== undefined) state.liveLimitDraft = String(lim)
      state.refreshing.clear()
      state.clearingLog = false
      if (!state.draftRequests['prefs.save']) state.savingPrefs = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      const fresh = prefsFromSnapshot(msg.data)
      if (!state.prefsDraft) state.prefsDraft = fresh
      else for (const key of Object.keys(fresh)) if (!state.prefsDirtyKeys.has(key)) state.prefsDraft[key] = fresh[key]
      if (!state.routingDirty) state.routingDraft = null
      markPanelDirty(['full'])
      break
    }
    case 'access': {
      state.access = state.tab === 'settings' && state.accessShowKey && msg.data?.base ? msg.data : null
      if (!state.access) state.accessRequested = ''
      finishDraft(msg)
      if (!state.draftRequests['access.save']) state.accessBusy = false
      markPanelDirty(['full'])
      break
    }
    case 'job': {
      if (state.snap) {
        state.snap.job = msg.job
        state.snap.busy = msg.job && msg.job.state === 'running'
        markPanelDirty(['full'])
      }
      break
    }
    case 'toast': {
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!hidden) showToast(displayText(msg.message), msg.tone === 'ok' ? 'ok' : msg.tone === 'error' ? 'error' : '')
      break
    }
    case 'error': {
      if (state.taskRequest?.requestId === msg.requestId) state.taskRequest = null
      for (const [type, req] of Object.entries(state.draftRequests)) {
        if (req.id !== msg.requestId) continue
        delete state.draftRequests[type]
      }
      state.refreshingSite = ''
      state.removing = ''
      state.refreshing.clear()
      state.clearingLog = false
      if (!state.draftRequests['prefs.save']) state.savingPrefs = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!hidden) showToast(displayText(msg.message) || t('requestFailed'), 'error')
      markPanelDirty(['full'])
      break
    }
    default:
      break
  }
})

kettu.onLocale(() => {
  if (panelGate.isHidden()) {
    markPanelDirty(['full'])
    return
  }
  render()
})
if (typeof kettu.onTheme === 'function') {
  kettu.onTheme(() => {
    if (panelGate.isHidden()) {
      state.themeDirty = true
      return
    }
    applyPanelTheme()
  })
}

// ---- wiring ----------------------------------------------------------------

function switchTab(tab) {
  if (tab === 'checkin') tab = 'tasks'
  if (!PANEL_TABS.includes(tab)) return
  state.confirmRemove = ''
  if (state.tab === 'settings' && tab !== 'settings') {
    document.getElementById('panel-settings').replaceChildren()
    hideAccessKey()
  }
  if (tab !== state.tab) {
    if (state.tab === 'accounts' && state.logins.size) document.getElementById('panel-accounts').replaceChildren()
    document.documentElement.scrollTop = 0
    state.taskMembers = ''
    state.taskConfirm = state.taskPicker = ''
  }
  state.tab = tab
  if (!state.snap) { renderBoot(); return }
  if (tab === 'live') panelGate.requestLivePoll()
  requestOverview()
  if (tab === 'accounts') requestAccountsAutoRefresh()
  render()
  const nav = document.getElementById('tabs'), button = document.getElementById('tab-' + tab)
  if (button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = button.offsetLeft + button.offsetWidth - nav.clientWidth + 12
  else if (button.offsetLeft < nav.scrollLeft) nav.scrollLeft = button.offsetLeft
}

for (const name of PANEL_TABS) {
  const tab = document.getElementById('tab-' + name)
  tab.setAttribute('aria-controls', 'panel-' + name)
  document.getElementById('panel-' + name).setAttribute('aria-labelledby', 'tab-' + name)
  tab.addEventListener('click', () => switchTab(name))
  tab.addEventListener('keydown', event => {
    const index = PANEL_TABS.indexOf(name), n = PANEL_TABS.length
    const target = { ArrowLeft: (index + n - 1) % n, ArrowRight: (index + 1) % n, Home: 0, End: n - 1 }[event.key]
    if (target === undefined) return
    event.preventDefault()
    document.getElementById('tab-' + PANEL_TABS[target]).focus()
    switchTab(PANEL_TABS[target])
  })
}

document.getElementById('refresh-btn').addEventListener('click', () => {
  if (!state.snap) { post({ type: 'hello' }); return }
  if (state.snap.accounts.some(canRefresh)) post({ type: 'refresh.run' })
  else post({ type: 'snapshot' })
})

// The script does not know that a page opened, so the page speaks first.
// Paint the chrome and a loading placeholder immediately, before the snapshot arrives.
if (typeof location !== 'undefined' && /[?&]tab=checkin(?:&|$)/.test(location.search)) state.tab = 'tasks'
function openPanel() {
  applyPanelTheme()
  state.themeDirty = false
  renderBoot()
  post({ type: 'hello' })
  requestAccountsAutoRefresh()
}

// A page may miss broadcasts while closed; live polling only runs while visible.
let livePollTimer = null
function startLivePollTimer() {
  if (livePollTimer !== null) return
  livePollTimer = setInterval(() => {
    if (state.tab === 'live') panelGate.requestLivePoll()
    requestOverview()
  }, 2000)
}
function stopLivePollTimer() {
  if (livePollTimer === null) return
  clearInterval(livePollTimer)
  livePollTimer = null
}
function onPanelVisibilityChange() {
  if (panelGate.isHidden()) {
    panelGate.onHidden()
    stopLivePollTimer()
    syncPolling()
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null }
    return
  }
  // Apply the latest hidden update once, then at most one refresh (live tab / missed pushes).
  startLivePollTimer()
  if (!state.snap) { openPanel(); return }
  document.getElementById('toast').hidden = true
  if (state.themeDirty) { state.themeDirty = false; applyPanelTheme() }
  panelGate.onVisible()
  syncPolling()
  requestOverview()
  if (state.tab === 'accounts') requestAccountsAutoRefresh()
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', onPanelVisibilityChange)
}
if (!panelGate.isHidden()) {
  openPanel()
  startLivePollTimer()
}
