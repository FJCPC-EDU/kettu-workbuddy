// kettu-workbuddy panel — runs inside Kettu's custom view frame.
// It has no network and no storage of its own: everything goes through
// kettu.postMessage / kettu.onMessage to the plugin script (src/70-panel.js).
// All text from the script is inserted with textContent, never as HTML.

const STR = {
  zh: {
    liveModel: '模型', liveStatus: '状态', liveTime: '时间', liveElapsed: '耗时', liveResult: '结果', liveUsage: '↑输入 ↓输出',
    refresh: '刷新',
    tabAccounts: '账号', tabUsage: '用量',
    identityLabel: '转发身份', identityDesktop: '桌面端', identityVscode: 'VSCode', identityCli: 'CLI', identityHint: '切换后从下一次转发生效；签到与积分不受影响。',
    windowsCLI: '本机 Windows CLI 聊天', cliEnable: '核验并启用', cliDisable: '停用', cliChecking: '处理中…',
    cliVerified: '上次核验通过', cliOn: '已启用 · 每轮核验', cliDefault: '默认登录', cliSeparate: '独立登录',
    cliAuthorize: '独立登录并启用', cliRevoke: '撤销独立登录', cliWaiting: '请在浏览器中授权此账号', cliCancel: '取消登录', cliCleanup: '已停用，需重试清理独立登录',
    cliWrong: '请核对国内站登录账号', cliLogin: 'CLI 登录已失效，请重新授权', cliChanged: '账号有变，请解除绑定后重新核验', cliUnavailable: '请检查 CodeBuddy CLI 2.192.0 和 Node.js', cliFailed: '上次请求失败，请查看实时记录',
    cliDefaultHint: '已有默认 CLI 登录可直接核验。也可在浏览器独立授权此账号，保留默认登录。',
    cliAuthHint: '在浏览器登录这张卡片对应的国内个人账号。不会切换默认 CLI 登录。',
    cliHint: '官方 CodeBuddy CLI 每轮核对 UID，接收完整文字历史。每个账号同时处理一个会话。',
    cliRevokeHint: '撤销会取消本号的聊天并删除这份本机登录。',
    cliCheckFailed: '无法核验本机 CLI，请检查安装和国内站登录。',
    cliIdentityHint: '上方身份适用于直接转发。选择 CLI 身份不会启用本机程序。',
    tabLive: '实时', liveAll: '全部', liveDone: '成功', liveFailed: '失败', liveRunning: '进行中', liveLimited: '限流', liveClear: '清空记录', liveEmpty: '还没有请求记录', liveRecent: '最近', liveTotal: '最近请求', liveCredits: '积分', liveNoCredits: '积分未返回', liveDelta: '余额差估算', liveUpstream: '上游返回', liveDetails: '请求详情', livePrepare: '准备', liveRoute: '路由', liveOpen: '上游连接', liveResponse: '响应中', liveComplete: '完成', liveHeaders: '等待响应头', liveInterrupted: '已中断', liveTokens: '输入 / 输出 / 总 tokens', liveSummary: '消息 / 工具 / max tokens', liveEnded: '结束时间', liveExpired: '账号过期', liveChina: '国内版', liveIntl: '国际版', livePending: '待路由',
    nonChatChina: 'WorkBuddy 国内版', nonChatIntl: 'WorkBuddy AI 国际版',
    liveRouteTitle: '请求路由', liveRouteClient: 'KETTU / 客户端', liveRouteModel: '模型', liveRouteSite: '版本', liveRouteAccount: '账号', liveRouteResult: '结果', liveRoutePick: '选择一条请求查看路由、耗时拆解与上下文组成', liveRouteResolved: '解析为 {model}', liveRouteUa: 'UA',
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
    tasksEnterpriseSkip: '企业账号不参与成长任务',
    tasksDone: '已完成 {n}',
    tasksHideNote: '需真人操作的任务（例如关注公众号）已隐藏，不会伪造完成。',
    tasksReward: '奖励 {credit} 积分',
    tasksProgress: '进度 {current}/{target}',
    tasksBusy: '处理中…',
    tasksUpdated: '更新于 {time}',
    deviceTokenTitle: '设备令牌（国内版防踢）',
    deviceTokenReady: '已生效',
    deviceTokenNotReady: '未生效',
    deviceTokenSource: '来源 {source}',
    deviceTokenExpires: '有效至 {time}',
    deviceTokenDetected: '检测到：{clients}',
    deviceTokenNoClient: '当前没有可用设备令牌',
    deviceTokenGuideClient: '已找到本机官方客户端。点击「立即生成」即可生成真实设备令牌，之后会自动刷新。',
    deviceTokenGuideInstall: '请安装带有官方 SDK 的 WorkBuddy 桌面端。CodeBuddy CLI 设备令牌不能用于桌面端。',
    deviceTokenGuideError: '最近一次生成失败：{reason}',
    deviceTokenRefresh: '立即生成',
    deviceTokenWorking: '生成中…',
    keyAdd: '添加 API Key',
    keyAddTitle: '添加 API Key 账号',
    keyAddHint: '在 WorkBuddy 的密钥页（国内版 workbuddy.cn/profile/keys，国际版 workbuddy.ai/profile/keys）创建 API Key，粘贴到这里即可作为备用账号参与模型与媒体转发。密钥只保存在本机账号存储中，不参与积分查询与自动续期。',
    pinComposer: '固定到输入框下方',
    pinComposerHint: '关闭后输入框下方不再显示 WorkBuddy 积分条',
    keySiteLabel: '版本',
    keyPlaceholder: '粘贴 API Key（如 ck_… / pt_…）',
    keySave: '保存 API Key',
    keyCancel: '取消',
    keyBadge: 'API Key',
    keyNoCredits: '积分未知（API Key 账号）',
    keyTail: '密钥 …{tail}',
    tabProvider: '模型',
    tabLog: '记录',
    headlineNone: '未添加账号',
    headline: '{alive}/{total} 个账号可用',
    headlineBusy: '正在执行…',
    statAccounts: '账号',
    statAlive: '可用',
    statRoutingSub: '路由 {n}',
    statChecked: '今日已签到',
    statCredits: '积分合计',
    statUsedToday: '今日已用积分（合计）', statUsedTodayEst: '含估算 {n}', statUsedTodayCount: '{n} 次',
    bootLoading: '正在加载…',
    addCn: '添加国内版账号',
    addIntl: '添加国际版账号',
    importAccount: '导入账号', importTitle: '导入账号', importHint: '选择导出的账号文件（单个账号 JSON、账号数组，或 {"accounts":[…] } 导出均可；也支持 access=… 形式的凭证文本），或在下方粘贴内容。插件在本地解析并提取身份凭证，自动补全 id、显示名、默认状态等缺失字段后写入本机账号存储；文件只在面板内读取，不会上传或写入日志。', importPick: '选择文件', importPaste: '粘贴凭证或 JSON', importPlaceholder: '粘贴账号 JSON 或 access=… / refresh=… 文本', importSubmit: '导入', importCancel: '取消', importBusy: '正在导入…', importEmpty: '请先选择文件或粘贴账号凭证', importFail: '读取文件失败', importNoFile: '无法读取该文件内容', importParsed: '已导入 {n} 个账号', importUpdated: '，更新 {n} 个',
    importAuto: '一键导入', importAutoBusy: '正在扫描…', importAutoHint: '自动扫描本机 WorkBuddy 桌面客户端与 CLI 的常用凭据和下载目录里的导出文件，只在本机读取并导入，不上传、不写入日志；找不到时会打开手动导入。', exportAll: '一键导出', exportBusy: '正在导出…', exportHint: '把当前全部账号（含完整凭据）导出到下载目录的 workbuddy-accounts-YYYYMMDD-HHmmss.json，文件只保存在本机。', importFallback: '未自动找到可导入的 WorkBuddy 凭证，请在下方选择文件或粘贴凭证。',
    modelHintNote: '路由只使用官方 /v3/config 模型目录中的真实数据（倍率、上下文、促销）；不再提供用户自定义价格 / 容量 / 免费到期。', routeManualTitle: '手动指定账号', routeManualPick: '请选择账号', routeOrder: '顺序', routeWeight: '权重', routeManualNote: '手动模式下按「顺序」依次尝试所选账号，权重仅用于权重模式。', routeNonManualNote: '当前为非手动模式：顺序与权重使用默认值（顺序按账号列表，权重 1），仅在「手动」或「权重」模式下需要调整。', routeModelNote: '价格按目录倍率（rate）比较，免费取目录免费标记或当前免费促销，容量取目录上下文窗口。', routingHint: '额度耗尽或风控后持续避让；未给恢复时间则显示未知。账号页「刷新」可确认余额并恢复未知模型/渠道限制；不会将已知空余额直接解除。每次最多尝试 8 个账号，开始输出后不切换。', routeDefault: '默认', routeModelCtx: '目录上下文',
    refreshSite: '刷新模型目录', refreshSiteBusy: '刷新中…', injectedLabel: '{name} 已注入', notInjectedLabel: '{name} 未注入',
    checkinJob: '签到任务',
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
    relogin: '重新登录',
    remove: '移除',
    confirmRemove: '移除账号 {name}？',
    credits: '积分',
    creditsUpdated: '上次更新 {time}',
    streak: '连登 {n} 天',
    checkedToday: '今日已签到',
    notCheckedToday: '今日未签到',
    noActivity: '当前没有签到活动',
    checkinIneligible: '今日不可签到',
    checkinFailed: '今日签到失败',
    expired: '已过期',
    routingOffBadge: '仅签到与刷新',
    routingOnBtn: '已启用',
    routingOffBtn: '未启用',
    routingToggleAria: '切换账号 {name} 的会话路由启用状态',
    routingOnTitle: '当前已启用会话路由，点击改为未启用（仅签到、刷新和自动续签）',
    routingOffTitle: '当前未启用会话路由（仅签到、刷新和自动续签），点击启用会话路由',
    modelLimitUpstreamTag: '上游限额', modelLimitUpstreamTagTitle: '上游已提示该模型额度用满；本地统计未到时按满值显示', modelLimitUpstreamFullNote: '上游提示已用满', modelLimitUpstreamNote: '上游额度用满', modelLimitCalls: '{n} 次调用',
    modelLimitsLabel: '有限额模型', modelLimitEstimated: '估算', modelLimitEstimatedTitle: '额度按本机使用记录与实测上限估算，不是上游给出的数值', modelLimitQuotaDaily: '日额度 {quota}', modelLimitQuotaWindow: '{hours} 小时额度 {quota}', modelLimitUsed: '已用 {used}', modelLimitResetAt: '{time} 重置', modelLimitUpstreamReset: '上游重置 {time}', modelLimitUpstreamFull: '上游额度用满', modelLimitReservePaused: '已暂停路由（保留 5%）',
    sessionRevokedBadge: '会话已吊销', sessionRevokedHint: '登录已被 WorkBuddy 吊销，会话路由已自动停用；重新登录后自动恢复。',
    enterprise: '企业',
    tokenValidUntil: '登录有效至 {time}',
    neverChecked: '今日未签到',
    privacyNote: '账号令牌只保存在本机插件存储中，不会显示在面板、日志或通知里。',
    needAccount: '请先添加账号，或重新登录已过期的账号。',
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
    providerTitle: '模型供应商',
    providerHint: '安装后即向 Kettu 注入 WorkBuddy 模型供应商；未登录时是占位模型，登录后自动写入模型目录。在 Kettu 的 设置 → 模型供应商 里为智能体开启后生效。',
    providerRegistered: '已注入',
    providerNotRegistered: '未注入',
    relayOriginNeeded: 'Kettu 要求本机回环地址由你亲手保存一次。打开本插件页的「设置」，地址已填好，点一次「保存」就会自动注入（之后升级不再询问）。',
    providerPlaceholderLogin: '已注入（等待登录）',
    providerPlaceholderNone: '已注入（未勾选模型）',
    providerPlaceholderError: '已注入（模型目录读取失败）',
    providerCatalogStale: '已注入（目录刷新失败）',
    providerPortBusy: '端口被占用',
    providerOff: '未启用',
    providerFailed: '注入失败',
    models: '已注入模型',
    catalogAt: '目录读取',
    catalogNext: '下次自动刷新',
    catalogTtlNote: '每 60 分钟自动重新读取',
    retryCatalog: '重试',
    endpoint: '接口地址',
    syncCatalog: '同步模型目录',
    providerLimit: '转发方式：插件在本机开一个 OpenAI 兼容接口，Kettu 的模型供应商指向它。你向这个模型发消息时，插件用已登录账号的令牌把请求包装成官方客户端的请求再发到 WorkBuddy，并原样转发回答。',
    providerModelsNote: '模型列表只来自已登录账号读取的 /v3/config 模型目录，每 60 分钟自动重新读取一次；没有内置模型列表。读取失败时不会写入假模型，会显示错误并可在下方重试。',
    providerNonChatTitle: '图片 / 视频 / 语音 / 嵌入模型',
    providerNonChatHint: '这些模型来自同一份 /v3/config 目录（按 tags 识别图片、改图、视频）以及插件固定的服务模型；Kettu 的模型供应商只接受聊天模型，所以它们不会写进聊天模型列表（智能体也不会拿它们当聊天模型）。它们与聊天共用同一个 OpenAI 兼容端口（/v1），设置里的「在 /v1/models 中列出媒体 / 语音 / 嵌入模型」开启时（默认开启）也会出现在 GET /v1/models 与 Kettu「获取模型 / 测试连接」读取的模型列表里，并按类型标注（type / capabilities）；端点：图片 /v1/images/generations 与 /v1/images/edits，视频 /v1/videos（异步任务，GET /v1/videos/{id} 查询，/cancel 取消），语音 /v1/audio/speech 与 /v1/audio/transcriptions，嵌入 /v1/embeddings；完整清单见 GET /v1/media/models。',
    providerMediaImage: '图片 / 改图',
    providerMediaVideo: '视频',
    providerServices: '语音 / 嵌入服务',
    providerMediaNone: '该版本的 /v3/config 目录里还没有图片或视频模型（登录并同步模型目录后显示）。',
    providerMediaOff: '媒体模型清单开关已关闭；端点仍可使用，但 /v1/models 只列出聊天模型。',
    providerMediaToggle: '在 /v1/models 中列出媒体 / 语音 / 嵌入模型',
    providerMediaToggleDesc: '关闭后 /v1/models 只列出聊天模型；/v1/media/models 与各端点不受影响。开启时这些模型以 type / capabilities 标注类型，并随 Kettu「获取模型」一起出现。',
    providerMediaInList: '包含在 /v1/models 与「获取模型」结果中',
    providerMediaNotListed: '未包含在 /v1/models（媒体模型开关已关闭）',
    providerFetchModelsHint: 'Kettu 的「获取模型 / 测试连接」读取本供应商的 /v1/{build}/models：同时列出聊天模型与媒体 / 语音 / 嵌入模型（受 /v1/models 开关控制）。',
    providerEfforts: '推理档位',
    providerImages: '支持图片输入',
    providerEffortsNone: '未声明推理档位',
    providerCustom: '企业自有',
    providerKeyOnly: '只有 API Key 账号：仅 ck_ / pt_ 开头的密钥可以读取 /v3/config 模型目录，其他密钥不会列出模型。',
    providerMediaModels: '媒体模型',
    providerSearchPh: '查找非聊天模型…',
    providerSearchClear: '清除查找',
    providerTaskWaitTitle: '视频任务',
    modelCatalogEmpty: '尚未读取到模型目录。请检查账号状态后点「同步模型目录」重试。',
    modelCatalogErrorHint: '无法读取 /v3/config 模型目录，因此没有写入真实模型列表。',
    modelCatalogStaleHint: '最近一次刷新失败，当前列表是上次成功读取的目录：{reason}',
    modelPickTitle: '选择要让 Kettu 看到的模型',
    modelPickHint: '点选模型即可切换是否写入 Kettu；按模型开发商分组，可搜索和查找。',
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
    modelTakesImages: '图片',
    modelEfforts: '推理 {n} 档',
    modelCustom: '企业',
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
    needConfirmTitle: '本机转发端口被占用',
    needConfirmBody: '本机转发端口 {origin} 被其他程序占用，模型供应商暂时无法注入。关闭占用该端口的程序后会自动重试，无需修改插件设置。',
    relayRunning: '本机转发已启动：{origin}',
    relayStopped: '本机转发尚未启动',
    failReason: '原因：{reason}',
    tabSettings: '设置',
    settingsTitle: '设置',
    secGeneral: '通知与模型',
    setAutoCheckin: '每日自动签到',
    setAutoCheckinDesc: '北京时间，最多两个时间点，用逗号分隔。国内个人账号每 15 分钟检查达标奖励，旅行到站领奖后再派，并自动开盒、抽奖和兑换连签奖励。仅使用任务能量、机会、补签卡和连签券，资格或费用不明时跳过。',
    setCheckinTime: '签到时间',
    setCheckinTimePh: 'HH:MM，例如 09:05',
    setNotify: '系统通知',
    setNotifyDesc: '签到 / 刷新完成、需要重新登录时发送通知。',
    secAccess: '局域网访问',
    accessEnable: '允许局域网设备访问（偏好开关）',
    accessEnableDesc: '默认关闭。打开后伴随程序在本机局域网 IPv4 的固定端口上提供无随机段的固定地址（仍需用户密钥），离线时也可用宿主开关控制是否放行局域网：建议同时打开本开关和 Kettu 插件页「它自己能做什么 / What it may do on its own」中的「允许局域网访问 / Allow from your local network」（宿主开关仅控制 Kettu 监听器自身绑定 0.0.0.0，脚本读不到它）。',
    accessKeySavedToast: '已更新局域网访问设置',
    balanceReserveBadge: '预留 20 积分 · 已暂停路由',
    balanceReserveHint: '余额低于 20 积分，后续请求不再路由到这个账号；充值或余额回到 20 以上后自动恢复。',
    accessHostSavedToast: '已保存本机局域网 IP',
    accessHostHint: '填写这台电脑的局域网 IPv4（Windows 命令提示符运行 ipconfig，看「无线局域网适配器 / 以太网适配器」的 IPv4 地址；Kettu 插件页「接收请求 / Receives requests」也显示局域网地址）。Kettu 的插件 API 不把网卡 IP 提供给脚本，所以需要填一次；填好后下面所有局域网地址和复制内容直接显示真实 IP，不再是占位符。',
    accessHostLabel: '本机局域网 IP',
    accessHostPh: '例如 192.168.1.10（留空 = 清除）',
    accessHostSave: '保存 IP',
    accessHostInvalid: '本机局域网 IP 需为局域网 IPv4 地址，例如 192.168.1.10、10.0.0.5 或 172.16.0.8（不含端口和路径）',
    accessHostSaved: '已保存本机局域网 IP',
    accessHostMissing: '还没有读到本机局域网 IP：点「重新探测」让原生伴随程序自动读取，或在下面手动填写（局域网地址与复制内容会直接显示真实 IP）。',
    accessHostMissingShort: '未检测到局域网 IP',
    accessHostNoLan: '点「重新探测」自动读取局域网 IP，或在上方手动填写后显示局域网地址与接口',
    accessPathNote: '路径固定为 /workbuddy（例如 /workbuddy/v1/models）。局域网访问开启后，原生伴随程序在本机固定端口上提供不带随机段的地址 http://<局域网IP>:<端口>/workbuddy/v1/...（仍需用户密钥）；下面的 /<监听器路径>/workbuddy/... 地址仍然可用，前面的随机串是 Kettu 监听器强制校验的密钥路径，不写入日志或快照。',
    accessAuthNote: '固定路径 /workbuddy/v1/... 每次都要带 Authorization: Bearer <密钥>（也支持 X-API-Key）；旧的 /u/v1/...、/u/<密钥>/v1/... 仍可用。',
    accessDetect: '重新探测',
    accessDetected: '自动读取',
    accessManual: '手动覆盖',
    accessNativeLabel: '原生伴随程序',
    accessNativeOn: '运行中（版本 {v}）',
    accessNativeOff: '不可用：沿用旧版方式（可手动填写局域网 IP）',
    accessNativeHost: '主机 {h}',
    accessLanIpsLabel: '本机局域网 IPv4（点击切换）',
    accessFixedBase: '固定地址（无随机段）',
    accessFixedLabel: '固定地址',
    accessFixedOff: '局域网访问开启且伴随程序运行后可用：http://<局域网IP>:<端口>/workbuddy/v1/...（不带随机段）',
    accessFixedError: '固定地址代理出错：{e}',
    accessHostFixed: '固定地址',
    accessHostHint: '原生伴随程序会自动读取这台电脑的局域网 IPv4（可点「重新探测」刷新、点上方列表切换网卡）；这里填写会覆盖自动结果（留空 = 恢复自动）。',
    accessKeyLabel: '访问密钥（可修改）',
    accessKeyDesc: '外部客户端用 Authorization: Bearer <密钥> 调用；密钥保存在本插件设置中，修改或重新生成后旧密钥立即失效（401），地址保持不变。',
    accessKeyPh: '至少 8 位，字母 / 数字 / . _ -',
    accessKeySave: '保存密钥',
    accessKeyRegenerate: '重新生成',
    accessKeySaved: '已保存访问密钥，旧密钥已失效',
    accessKeyInvalid: '密钥需为 8–64 位，只能包含字母、数字和 . _ -',
    accessKeyShow: '显示密钥',
    accessKeyHide: '隐藏密钥',
    accessKeyHint: '完整密钥只需在本页查看与复制；在 Kettu 设置 → 模型供应商等客户端里填写下面任一 Base URL，并带上 Authorization 请求头。',
    accessPortLabel: '端口',
    accessPortDesc: '聊天与图片 / 视频 / 语音 / 嵌入共用同一个本机监听端口，在 Kettu 插件页「接收请求」里能看到同一个地址。',
    accessLoopbackBase: '本机 OpenAI 兼容地址（Base URL）',
    accessLanBase: '局域网 OpenAI 兼容地址（Base URL）',
    accessAuthHeader: '认证请求头',
    accessCopy: '复制',
    accessCopied: '已复制到剪贴板',
    accessHostLoopback: '本机 127.0.0.1',
    accessHostLan: '局域网 IP',
    accessEndpoint: '接口',
    accessEndpointPath: '路径 / 地址',
    accessEndpointMethod: '方法',
    accessEndpointsTitle: '全部接口（媒体与聊天同一端口）',
    accessMcpNote: 'MCP 端点给智能体用（插件已自动注册到 Kettu）；外部访问同样需要 Bearer 密钥。',
    accessNotRunning: '本机转发监听尚未启动，地址会在启动后显示。',
    accessKeyMissing: '还没有生成密钥，点击「重新生成」创建。',
    setRegisterProviders: '向 Kettu 注入 WorkBuddy 模型供应商',
    setRegisterProvidersDesc: '关闭后会从 Kettu 移除 WorkBuddy 供应商，重新打开即恢复注入。',
    setLoginWarmup: '登录预热（分钟，0 为关闭）',
    setLoginWarmupDesc: '仅影响刚登录账号的路由优先级，不阻止签到。默认 0 关闭；与 hub 的 login_warmup_minutes 一致。',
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
    openedLogin: '已在浏览器打开登录页',
  },
  en: {
    liveModel: 'Model', liveStatus: 'Status', liveTime: 'Time', liveElapsed: 'Duration', liveResult: 'Result', liveUsage: '↑In ↓Out',
    refresh: 'Refresh',
    tabAccounts: 'Accounts', tabUsage: 'Usage',
    identityLabel: 'Relay identity', identityDesktop: 'Desktop', identityVscode: 'VSCode', identityCli: 'CLI', identityHint: 'Applies to the next relay request. Check-in and credits keep their client profile.',
    windowsCLI: 'Local Windows CLI chat', cliEnable: 'Verify and enable', cliDisable: 'Disable', cliChecking: 'Working…',
    cliVerified: 'Last check passed', cliOn: 'On · Checked each turn', cliDefault: 'Default login', cliSeparate: 'Separate login',
    cliAuthorize: 'Sign in separately', cliRevoke: 'Remove separate login', cliWaiting: 'Approve this account in the browser', cliCancel: 'Cancel sign-in', cliCleanup: 'Disabled. Retry removing this login.',
    cliWrong: 'Check the China account signed in to the CLI', cliLogin: 'Sign in again to use the CLI', cliChanged: 'Account changed. Unlink and verify again.', cliUnavailable: 'Check CodeBuddy CLI 2.192.0 and Node.js', cliFailed: 'Last request failed. See Live for details.',
    cliDefaultHint: 'Verify an existing default CLI login or sign in separately in the browser. The default login stays in place.',
    cliAuthHint: 'Sign in to this personal China account in the browser. Your default CLI login stays in place.',
    cliHint: 'CodeBuddy CLI checks the UID and receives the full text history each turn. One active chat per account.',
    cliRevokeHint: 'Removing this local login cancels its active chat.',
    cliCheckFailed: 'Could not verify the local CLI. Check the installation and China sign-in.',
    cliIdentityHint: 'The profiles above apply to direct relay. The CLI profile leaves the local program off.',
    tabLive: 'Live', liveAll: 'All', liveDone: 'Succeeded', liveFailed: 'Failed', liveRunning: 'Running', liveLimited: 'Rate limited', liveClear: 'Clear records', liveEmpty: 'No requests yet', liveRecent: 'Latest', liveTotal: 'Recent requests', liveCredits: 'Credits', liveNoCredits: 'Credits not returned', liveDelta: 'Balance estimate', liveUpstream: 'From upstream', liveDetails: 'Request details', livePrepare: 'Preparing', liveRoute: 'Routing', liveOpen: 'Opening upstream', liveResponse: 'Responding', liveComplete: 'Completed', liveHeaders: 'Waiting for headers', liveInterrupted: 'Interrupted', liveTokens: 'Input / output / total tokens', liveSummary: 'Messages / tools / max tokens', liveEnded: 'Ended at', liveExpired: 'Account expired', liveChina: 'China', liveIntl: 'International', livePending: 'Awaiting route',
    nonChatChina: 'WorkBuddy China', nonChatIntl: 'WorkBuddy AI International',
    liveRouteTitle: 'Request route', liveRouteClient: 'KETTU / Client', liveRouteModel: 'Model', liveRouteSite: 'Version', liveRouteAccount: 'Account', liveRouteResult: 'Result', liveRoutePick: 'Select a request to inspect its route, timing and context', liveRouteResolved: 'Resolved to {model}', liveRouteUa: 'UA',
    liveLimitLabel: 'Rows to keep', liveLimitHint: 'How many recent request records the Live tab keeps ({min}–{max}), default 200. Takes effect and saves immediately.', liveLimitApply: 'Apply', liveLimitRange: 'Enter an integer between {min} and {max}', liveLimitSaved: 'Live records now keep the latest {n}', liveLimitUnit: 'rows',
    usageTabTitle: 'Usage today', usageTabHint: "Today's used credits by Beijing calendar day for every account and every model (chat plus image, edit, video, speech synthesis and transcription, embeddings), with call counts and tokens. Credits come from the upstream reply or a balance-difference estimate; calls without credit data count as calls only — never an invented number.", usageAccountsTitle: 'By account', usageModelsTitle: 'By model', usageKindsTitle: 'By kind', usageSourceTitle: 'Source',
    usageTotalCredits: 'Credits today', usageTotalCalls: 'Calls', usageTotalTokens: 'Tokens', usageMediaCredits: 'Non-chat credits', usageMediaCalls: 'Non-chat calls', usageEstimated: 'incl. est. {n}', usageNoData: 'No usage yet today', usageNoDataDesc: 'Send a request to a WorkBuddy chat model or to an image / video / speech / embedding model and usage appears here per account and model.', usageNoCredits: 'No credit returned', usageCallsUnit: '{n} calls', usageTokensUnit: '{n} tok', usageCreditsUnit: '{n} credits', usageEstTag: 'est', usageSourceHttp: 'Local HTTP', usageSourceMcp: 'MCP', usageHistoryTitle: 'Last {n} days', usageModelMedia: 'Non-chat', usageKindChat: 'Chat', usageKindImage: 'Image', usageKindVideo: 'Video', usageKindTts: 'Text to speech', usageKindAsr: 'Speech to text', usageKindEmbedding: 'Embedding', usageKindMessages: 'Messages', usageKindResponses: 'Responses', usageCreditHintModel: 'credits + calls + tokens', usageCreditHintAccount: 'credits + calls', liveRouteUa: 'UA',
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
    tasksEnterpriseSkip: 'Enterprise accounts do not take part in growth tasks',
    tasksDone: 'Completed {n}',
    tasksHideNote: 'Tasks that need a real person (such as following the official account) are hidden and never faked.',
    tasksReward: 'Reward {credit} credits',
    tasksProgress: 'Progress {current}/{target}',
    tasksBusy: 'Working…',
    tasksUpdated: 'Updated {time}',
    deviceTokenTitle: 'Device token (CN risk control)',
    deviceTokenReady: 'Active',
    deviceTokenNotReady: 'Not active',
    deviceTokenSource: 'Source {source}',
    deviceTokenExpires: 'Valid until {time}',
    deviceTokenDetected: 'Detected: {clients}',
    deviceTokenNoClient: 'No device token available',
    deviceTokenGuideClient: 'An official client was found. Press Generate now to create a real device token; it refreshes automatically afterwards.',
    deviceTokenGuideInstall: 'Install the WorkBuddy desktop app with its official SDK. CLI device tokens are not used for desktop requests.',
    deviceTokenGuideError: 'Last generation failed: {reason}',
    deviceTokenRefresh: 'Generate now',
    deviceTokenWorking: 'Generating…',
    keyAdd: 'Add API key',
    keyAddTitle: 'Add an API key account',
    keyAddHint: 'Create an API key on the build\'s keys page (workbuddy.cn/profile/keys or workbuddy.ai/profile/keys) and paste it here to use it as a backup account for model and media relay. The key stays in this computer\'s account storage only; it is not renewed and has no credit balance.',
    pinComposer: 'Pin under composer',
    pinComposerHint: 'When off, the WorkBuddy credits row is hidden under the composer',
    keySiteLabel: 'Build',
    keyPlaceholder: 'Paste the API key (ck_… / pt_…)',
    keySave: 'Save API key',
    keyCancel: 'Cancel',
    keyBadge: 'API key',
    keyNoCredits: 'Credits unknown (API key account)',
    keyTail: 'key …{tail}',
    tabProvider: 'Models',
    tabLog: 'Log',
    headlineNone: 'No account yet',
    headline: '{alive}/{total} accounts ready',
    headlineBusy: 'Running…',
    statAccounts: 'Accounts',
    statAlive: 'Ready',
    statRoutingSub: 'Routing {n}',
    statChecked: 'Checked in today',
    statCredits: 'Total credits',
    statUsedToday: 'Credits used today', statUsedTodayEst: 'incl. est. {n}', statUsedTodayCount: '{n} req',
    bootLoading: 'Loading…',
    addCn: 'Add China account',
    addIntl: 'Add International account',
    importAccount: 'Import accounts', importTitle: 'Import accounts', importHint: 'Choose an exported account file (a single account JSON, an array, or an {"accounts":[…]} export; access=… credential text works too) or paste it below. The plugin parses it locally, extracts the credentials and fills missing fields such as id, display name and defaults before saving to local account storage. The file is read in the panel only — never uploaded or logged.', importPick: 'Choose file', importPaste: 'Paste credentials or JSON', importPlaceholder: 'Paste account JSON or access=… / refresh=… text', importSubmit: 'Import', importCancel: 'Cancel', importBusy: 'Importing…', importEmpty: 'Choose a file or paste credentials first', importFail: 'Could not read the file', importNoFile: 'The file has no readable text', importParsed: 'Imported {n} account(s)', importUpdated: ', updated {n}',
    importAuto: 'One-click import', importAutoBusy: 'Scanning…', importAutoHint: 'Scan this computer for WorkBuddy desktop/CLI credentials and export files in Downloads, read them locally and import them. Nothing is uploaded or logged; manual import opens as a fallback if nothing is found.', exportAll: 'One-click export', exportBusy: 'Exporting…', exportHint: 'Export all accounts (with full credentials) to workbuddy-accounts-YYYYMMDD-HHmmss.json in your Downloads folder. The file stays on this computer.', importFallback: 'No WorkBuddy credentials were found automatically. Choose an account file or paste credentials below.',
    modelHintNote: 'Routing uses only real /v3/config catalogue data (rate, context, promotions); custom user prices / capacity / free expiry are removed.', routeManualTitle: 'Manual account', routeManualPick: 'Select an account', routeOrder: 'Order', routeWeight: 'Weight', routeManualNote: 'Manual mode tries the selected account first; order and weight apply to order / weight modes.', routeNonManualNote: 'Not in manual mode: order and weight stay at their defaults (list order, weight 1) and are only needed for Manual or Weight mode.', routeModelNote: 'Price compares the catalogue rate, free uses the catalogue free flag or a live free promotion, capacity uses the catalogue context window.', routingHint: 'Exhausted or restricted accounts stay blocked; unknown reset times remain unknown. Account Refresh confirms balance and clears unknown model/channel restrictions, never a known empty balance. At most 8 accounts per request; no switching after output.', routeDefault: 'Default', routeModelCtx: 'Catalogue context',
    refreshSite: 'Refresh catalogue', refreshSiteBusy: 'Refreshing…', injectedLabel: '{name} injected', notInjectedLabel: '{name} not injected',
    checkinJob: 'Check-in',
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
    relogin: 'Sign in again',
    remove: 'Remove',
    confirmRemove: 'Remove account {name}?',
    credits: 'Credits',
    creditsUpdated: 'Updated {time}',
    streak: '{n} day streak',
    checkedToday: 'Checked in today',
    notCheckedToday: 'Not checked in today',
    noActivity: 'No check-in activity',
    checkinIneligible: 'Not eligible today',
    checkinFailed: 'Check-in failed today',
    expired: 'Expired',
    routingOffBadge: 'Check-in and refresh only',
    routingOnBtn: 'Enabled',
    routingOffBtn: 'Disabled',
    routingToggleAria: 'Toggle chat routing for account {name}',
    routingOnTitle: 'Chat routing enabled; click to disable (check-in, refresh and token renewal still run)',
    routingOffTitle: 'Chat routing disabled (check-in, refresh and token renewal still run); click to enable',
    modelLimitUpstreamTag: 'upstream limit', modelLimitUpstreamTagTitle: 'Upstream reported this model\'s quota reached; shown full even before the local count gets there', modelLimitUpstreamFullNote: 'upstream reported full', modelLimitUpstreamNote: 'upstream full', modelLimitCalls: '{n} calls',
    modelLimitsLabel: 'Limited models', modelLimitEstimated: 'est.', modelLimitEstimatedTitle: 'Quota is estimated from local usage against a measured cap, not a value reported upstream', modelLimitQuotaDaily: 'Daily quota {quota}', modelLimitQuotaWindow: '{hours}h quota {quota}', modelLimitUsed: 'used {used}', modelLimitResetAt: 'resets {time}', modelLimitUpstreamReset: 'upstream reset {time}', modelLimitUpstreamFull: 'upstream quota reached', modelLimitReservePaused: 'routing paused (5% kept)',
    sessionRevokedBadge: 'Session revoked', sessionRevokedHint: 'WorkBuddy revoked this sign-in; chat routing was switched off automatically and comes back after signing in again.',
    enterprise: 'Enterprise',
    tokenValidUntil: 'Sign-in valid until {time}',
    neverChecked: 'Not checked in today',
    privacyNote: 'Tokens stay in the plugin storage on this computer and never appear in the panel, log or notifications.',
    needAccount: 'Add an account first, or sign in again to an expired one.',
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
    providerTitle: 'Model providers',
    providerHint: 'The WorkBuddy providers are injected into Kettu right after install: a placeholder model until you sign in, then the real catalogue. Enable them for an agent in Settings → Model providers.',
    providerRegistered: 'Injected',
    providerNotRegistered: 'Not injected',
    relayOriginNeeded: 'Kettu lets a plugin provider reach a loopback address only after you save it once. Open this plugin\'s page, Settings, press Save with the filled address, and the models are injected; later upgrades keep it.',
    providerPlaceholderLogin: 'Injected (waiting for sign-in)',
    providerPlaceholderNone: 'Injected (no model ticked)',
    providerPlaceholderError: 'Injected (catalogue read failed)',
    providerCatalogStale: 'Injected (catalogue refresh failed)',
    providerPortBusy: 'Port busy',
    providerOff: 'Off',
    providerFailed: 'Injection failed',
    models: 'Injected models',
    catalogAt: 'Catalogue read',
    catalogNext: 'Next automatic refresh',
    catalogTtlNote: 'Re-read every 60 minutes',
    retryCatalog: 'Retry',
    endpoint: 'Endpoint',
    syncCatalog: 'Sync catalogue',
    providerLimit: 'How it works: the plugin runs an OpenAI-compatible loopback relay and Kettu\'s WorkBuddy provider points at it. Chats to that model are wrapped as the official desktop client\'s request and relayed to WorkBuddy.',
    providerModelsNote: 'The model list comes only from the /v3/config catalogue read with a signed-in account; it is re-read every 60 minutes. There is no built-in model list. A failed read never writes made-up models; the error is shown and can be retried below.',
    providerNonChatTitle: 'Image / video / speech / embedding models',
    providerNonChatHint: 'These come from the same /v3/config catalogue (image, edit and video models by their tags) plus the plugin\'s fixed service models. Kettu model providers only take chat models, so they are never written into the chat list — they share the same OpenAI-compatible relay port (/v1) with chat. With "List media / speech / embedding models in /v1/models" on (the default) they are listed by GET /v1/models and by the model list Kettu\'s "fetch models / test connection" reads, tagged with `type` / `capabilities`; endpoints: images /v1/images/generations and /v1/images/edits, videos /v1/videos (async task; GET /v1/videos/{id}, POST /v1/videos/{id}/cancel), speech /v1/audio/speech and /v1/audio/transcriptions, embeddings /v1/embeddings; GET /v1/media/models lists them all.',
    providerMediaImage: 'Image / edit',
    providerMediaVideo: 'Video',
    providerServices: 'Speech / embedding services',
    providerMediaNone: 'No image or video model in this build\'s /v3/config catalogue yet (shown after sign-in and a catalogue sync).',
    providerMediaOff: 'The media model listing switch is off; endpoints still work, but /v1/models lists chat models only.',
    providerMediaToggle: 'List media / speech / embedding models in /v1/models',
    providerMediaToggleDesc: 'When off, /v1/models lists chat models only; /v1/media/models and the endpoints keep working. When on, these models carry type / capabilities tags and come back with Kettu\'s "fetch models".',
    providerMediaInList: 'Listed by /v1/models and "fetch models"',
    providerMediaNotListed: 'Not listed by /v1/models (media listing switch is off)',
    providerFetchModelsHint: 'Kettu\'s "fetch models / test connection" reads this provider\'s /v1/{build}/models: chat models plus media / speech / embedding models (controlled by the /v1/models switch).',
    providerEfforts: 'Reasoning levels',
    providerImages: 'Takes images',
    providerEffortsNone: 'No reasoning levels declared',
    providerCustom: 'Enterprise',
    providerKeyOnly: 'API key accounts only: only ck_ / pt_ keys read the /v3/config catalogue; other keys list no models.',
    providerMediaModels: 'Media models',
    providerSearchPh: 'Find a non-chat model…',
    providerSearchClear: 'Clear search',
    providerTaskWaitTitle: 'Video tasks',
    modelCatalogEmpty: 'No model catalogue has been read yet. Check the account and click "Sync catalogue" to retry.',
    modelCatalogErrorHint: 'The /v3/config model catalogue could not be read, so no real model list was written.',
    modelCatalogStaleHint: 'The last refresh failed; this list is the last catalogue read successfully: {reason}',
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
    modelEmpty: 'No matching models',
    modelClearFilters: 'Clear filters',
    modelCount: '{n} / {total} selected',
    modelCountNone: 'No model selected',
    modelNonePicked: 'No model selected (Kettu only sees a placeholder model)',
    modelTagNew: 'New',
    modelTagPromo: 'Limited',
    modelFree: 'Free',
    modelTakesImages: 'Images',
    modelEfforts: 'Reasoning {n} levels',
    modelCustom: 'Enterprise',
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
    needConfirmTitle: 'Local relay port is busy',
    needConfirmBody: 'The local relay port {origin} is used by another program, so the model providers cannot be injected yet. Close that program and the plugin retries automatically — no plugin setting needs editing.',
    relayRunning: 'Loopback relay is running at {origin}',
    relayStopped: 'Loopback relay is not running',
    failReason: 'Reason: {reason}',
    tabSettings: 'Settings',
    settingsTitle: 'Settings',
    secGeneral: 'Notifications and models',
    setAutoCheckin: 'Daily check-in',
    setAutoCheckinDesc: 'Up to two comma-separated Beijing times. China personal accounts check rewards every 15 minutes, collect arrivals before travel, open boxes, draw and redeem streak rewards. Only task energy, chances, makeup cards and streak vouchers are used. Unknown eligibility or costs are skipped.',
    setCheckinTime: 'Check-in time',
    setCheckinTimePh: 'HH:MM, such as 09:05',
    setNotify: 'System notifications',
    setNotifyDesc: 'Tell when check-in or refresh finished, or an account needs signing in again.',
    secAccess: 'LAN access',
    accessEnable: 'Allow devices on the local network (preference switch)',
    accessEnableDesc: 'Off by default. When on, the native companion serves the fixed port on this computer\'s LAN IPv4 without the random segment (the user key is still required). For LAN devices, we also recommend turning on "Allow from your local network" on this plugin\'s page (what Kettu\'s own listener binds; the plugin can neither read nor change that host switch).',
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
    accessNativeOff: 'Unavailable: using the older behaviour (type a LAN IP manually)',
    accessNativeHost: 'Host {h}',
    accessLanIpsLabel: 'This computer\'s LAN IPv4 (click to switch)',
    accessFixedBase: 'Fixed address (no random segment)',
    accessFixedLabel: 'Fixed',
    accessFixedOff: 'Available with LAN access on and the companion running: http://<局域网IP>:<端口>/workbuddy/v1/...（不带随机段，地址始终显示真实 IP，无 `<LAN-IP>` 占位符）',
    accessFixedError: 'Fixed-address proxy error: {e}',
    accessHostFixed: 'Fixed',
    accessHostLabel: 'This computer\'s LAN IP',
    accessHostPh: 'e.g. 192.168.1.10 (empty clears)',
    accessHostSave: 'Save IP',
    accessHostInvalid: 'The LAN IP must be a private IPv4 address such as 192.168.1.10, 10.0.0.5 or 172.16.0.8 (no port or path)',
    accessHostSaved: 'LAN IP saved',
    accessHostMissing: 'No LAN IP detected yet: click "Detect again" to let the native companion read it, or type it below (the LAN addresses and copy text show the real IP).',
    accessHostMissingShort: 'LAN IP not set',
    accessHostNoLan: 'Click "Detect again" to read the LAN IP automatically, or type it above to show the LAN addresses and endpoints',
    accessPathNote: 'The path is fixed to /workbuddy (e.g. /workbuddy/v1/models). With LAN access on, the native companion serves the fixed port without the random segment: http://<LAN-IP>:<port>/workbuddy/v1/... (the user key is still required; addresses show the real IP, 无 `<LAN-IP>` 占位符). The /<listener path>/workbuddy/... addresses below keep working; the random listener path is never written to logs or snapshots.',
    accessAuthNote: 'Fixed /workbuddy/v1/... always needs Authorization: Bearer <key> (X-API-Key works too); the older /u/v1/... and /u/<key>/v1/... still work.',
    accessKeyLabel: 'Access key (editable)',
    accessKeyDesc: 'External clients call with Authorization: Bearer <key>. The key is stored in the plugin\'s own settings; changing or regenerating it invalidates the old key at once (401) while the addresses stay the same.',
    accessKeyPh: 'At least 8 chars: letters, digits, . _ -',
    accessKeySave: 'Save key',
    accessKeyRegenerate: 'Regenerate',
    accessKeySaved: 'Access key saved; the old key no longer works',
    accessKeyInvalid: 'The key must be 8–64 characters of letters, digits and . _ -',
    accessKeyShow: 'Show key',
    accessKeyHide: 'Hide key',
    accessKeyHint: 'The full key is only shown and copied here; in Kettu Settings → Model providers and other clients, enter one of the base URLs below with the Authorization header.',
    accessPortLabel: 'Port',
    accessPortDesc: 'Chat and image / video / speech / embedding share the same local listener port; the plugin page ("Receives requests") shows the same address.',
    accessLoopbackBase: 'Loopback OpenAI-compatible base URL',
    accessLanBase: 'LAN OpenAI-compatible base URL',
    accessAuthHeader: 'Auth header',
    accessCopy: 'Copy',
    accessCopied: 'Copied to the clipboard',
    accessHostLoopback: 'Loopback 127.0.0.1',
    accessHostLan: 'LAN IP',
    accessEndpoint: 'Endpoint',
    accessEndpointPath: 'Path / URL',
    accessEndpointMethod: 'Method',
    accessEndpointsTitle: 'All endpoints (media and chat share one port)',
    accessMcpNote: 'The MCP endpoint is for agents (already registered in Kettu automatically); external access still needs the Bearer key.',
    accessNotRunning: 'The local relay listener is not running yet; addresses appear once it starts.',
    accessKeyMissing: 'No key yet — click "Regenerate" to create one.',
    setRegisterProviders: 'Inject WorkBuddy model providers into Kettu',
    setRegisterProvidersDesc: 'Turning it off removes the WorkBuddy providers from Kettu; turning it on injects them again.',
    setLoginWarmup: 'Login warm-up (minutes, 0 is off)',
    setLoginWarmupDesc: 'Only lowers routing priority for a freshly signed-in account and never blocks check-in. Default 0 (off), matching the hub login_warmup_minutes.',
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
    openedLogin: 'Opened the sign-in page in your browser',
  },
}

const ICONS = {
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  download: '<path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/>',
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
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3M14 9l2 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.4 2.6 2.6L16 9.5"/>',
  alert: '<path d="M12 4 3 20h18z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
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

const state = {
  snap: null,
  liveFilter: 'all',
  liveSelected: '',
  liveFollowing: true,
  tab: 'accounts',
  taskView: 'queue',
  tasksBusy: false,
  deviceTokenBusy: false,
  showImportForm: false,
  importText: '',
  importName: '',
  importBusy: false,
  autoImportBusy: false,
  exportBusy: false,
  importFallbackNote: '',
  liveLimitDraft: '',
  refreshingSite: '',
  showKeyForm: false,
  keySite: 'workbuddy',
  keyDraft: '',
  keySaving: false,
  startingLogin: false,
  polling: new Map(),
  refreshing: new Set(),
  togglingRouting: new Set(),
  changingCLI: new Map(),
  clearingLog: false,
  confirmRemove: '',
  prefsDraft: null,
  prefsDirty: false,
  prefsDirtyKeys: new Set(),
  // LAN access (0.4.25): full key + addresses arrive in the `access` reply to `access.get`.
  access: null,
  accessKeyTail: '',
  accessHost: 'loopback',
  accessKeyDraft: '',
  accessKeyDirty: false,
  accessShowKey: false,
  accessRequested: false,
  accessBusy: false,
  // 0.4.26: the computer's LAN IPv4 typed in the Settings block (saved to prefs.access.lanIp).
  accessLanIpDraft: '',
  accessLanIpDirty: false,
  accessLanIpShow: false,
  // 0.5.0: host switch also offers the fixed-address proxy (no random segment) when active.
  accessFixedHost: true,
  routingDraft: null,
  routingDirty: false,
  draftRequests: {},
  draftSequence: 0,
  liveRevision: null,
  savingPrefs: false,
  savingModels: false,
  rendering: false,
  catalogSite: 'workbuddy',
  modelQuery: {},
  modelFilter: {},
  themeDirty: false,
  dirty: { full: false, live: false, accounts: false, durations: false, usage: false },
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
  if (msg.saved === 'account.import' || msg.saved === 'account.importPath') {
    state.importBusy = false
    if (pending.stamp === state.importText) {
      state.showImportForm = false
      state.importText = ''
      state.importName = ''
    }
  } else if (msg.saved === 'account.importAuto') {
    state.autoImportBusy = false
    if (msg.importFallback) {
      state.importFallbackNote = String(msg.message || t('importFallback'))
      state.showImportForm = true
    } else {
      state.importFallbackNote = ''
    }
  } else if (msg.saved === 'account.export') {
    state.exportBusy = false
  } else if (msg.saved === 'prefs.save') {
    for (const [key, value] of Object.entries(pending.stamp)) if (state.prefsDraft[key] === value) state.prefsDirtyKeys.delete(key)
    state.prefsDirty = state.prefsDirtyKeys.size > 0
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
  return !!(a.checkin && a.checkin.day === bjToday() && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done' || (a.checkin.source === 'upstream' && a.checkin.outcome === 'done')))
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

function jobHeadline(job) {
  if (!job) return ''
  return t(job.kind === 'checkin' ? 'checkinJob' : 'refreshAll')
}

// ---- render: header & tabs -------------------------------------------------

function renderHeader() {
  const snap = state.snap
  document.getElementById('version').textContent = snap ? 'v' + snap.version : 'v…'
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

const PANEL_TABS = ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']

function renderTabs() {
  const snap = state.snap
  const tabs = [
    ['accounts', 'user', 'tabAccounts', snap ? snap.accounts.length : 0],
    ['usage', 'chart', 'tabUsage', 0],
    ['tasks', 'list', 'tabTasks', snap && snap.tasks ? snap.tasks.accounts.reduce((n, a) => n + (a.open && !a.stale ? a.open.filter(task => task.action === 'claim').length : 0), 0) : 0],
    ['provider', 'layers', 'tabProvider', snap ? Object.keys(snap.providers || {}).filter((k) => snap.providers[k].registered).length : 0],
    ['settings', 'gear', 'tabSettings', 0],
    ['log', 'clock', 'tabLog', 0],
    ['live', 'activity', 'tabLive', 0],
  ]
  for (const [id, ic, labelKey, count] of tabs) {
    const btn = document.getElementById('tab-' + id)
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
  if (!a || a.expired || a.isKey) return false
  const total = a.credits && typeof a.credits.total === 'number' && Number.isFinite(a.credits.total) ? a.credits.total : null
  return total !== null && total < 20
}

function cliStatusKey(status) {
  return { verified: 'cliVerified', login: 'cliLogin', mismatch: 'cliWrong', changed: 'cliChanged', unavailable: 'cliUnavailable', cleanup: 'cliCleanup' }[status]
}

function renderWindowsCLI(a) {
  const cli = a.windowsCLI
  const linked = cli?.enabled || cli?.status === 'cleanup'
  if (!cli || (a.expired && !linked)) return null
  const action = state.changingCLI.get(a.id)
  const waiting = action === 'login' || cli.pending
  const status = waiting ? 'cliWaiting' : cliStatusKey(cli.status) || (cli.status ? 'cliFailed' : cli.enabled ? 'cliOn' : '')
  const source = linked ? t(cli.independent ? 'cliSeparate' : 'cliDefault') + ' · ' : ''
  const hint = linked ? t('cliHint') + (cli.independent ? ' ' + t('cliRevokeHint') : '') : t(cli.other || waiting ? 'cliAuthHint' : 'cliDefaultHint')
  const button = (label, enabled, independent = false) => el('button', {
    class: 'btn small', type: 'button', disabled: action === 'busy', text: t(action === 'busy' ? 'cliChecking' : label),
    on: { click: () => {
      if (state.changingCLI.has(a.id) && label !== 'cliCancel') return
      state.changingCLI.set(a.id, independent ? 'login' : 'busy')
      post({ type: 'account.windowsCLI', id: a.id, enabled, ...(independent ? { independent: true } : {}) })
      markPanelDirty(['accounts'])
    } },
  })
  return el('div', { class: 'windows-cli' },
    el('div', { class: 'account-identity' },
      el('strong', { text: t('windowsCLI') }),
      status ? el('span', { class: 'cli-status', role: 'status', text: source + t(status) }) : null,
      !linked && !cli.other && !waiting && !action ? button('cliEnable', true) : null,
      waiting ? button('cliCancel', false) : linked ? button(cli.independent ? 'cliRevoke' : 'cliDisable', false) : button('cliAuthorize', true, true)),
    el('p', { class: 'identity-hint', text: hint }))
}

function renderAccountCard(a) {
  const now = state.snap && typeof state.snap.now === 'number' ? state.snap.now : Date.now()
  const expired = !!a.expired
  const routingOn = accountRoutingEnabled(a)
  const toggling = state.togglingRouting.has(a.id)
  const identityGroup = el('div', { class: 'identity-pills', role: 'group', 'aria-label': t('identityLabel') + ' · ' + a.name })
  let switchingIdentity = false
  for (const [value, key] of [['desktop', 'identityDesktop'], ['vscode', 'identityVscode'], ['cli', 'identityCli']]) {
    identityGroup.append(el('button', {
      class: 'identity-pill', type: 'button',
      text: t(key), 'aria-pressed': String(value === (a.identity || 'desktop')),
      title: t(key),
      on: { click: () => {
        if (switchingIdentity || value === (a.identity || 'desktop')) return
        switchingIdentity = true
        for (const button of identityGroup.children) button.disabled = true
        post({ type: 'account.identity', id: a.id, identity: value })
      } },
    }))
  }
  const badges = [
    el('span', { class: 'badge ' + (a.intl ? 'info' : 'accent'), text: a.siteShort }),
  ]
  if (expired) badges.push(el('span', { class: 'badge danger', text: t('expired') }))
  else if (!routingOn) badges.push(el('span', { class: 'badge warning', text: t('routingOffBadge') }))
  if (a.routingAutoDisabled) badges.push(el('span', { class: 'badge danger', text: t('sessionRevokedBadge'), title: t('sessionRevokedHint') }))
  // Balance reserve (0.4.26): an available account under 20 credits is shown as paused for routing.
  if (accountBalanceReserved(a)) badges.push(el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }))
  if (a.enterprise) badges.push(el('span', { class: 'badge warning', text: t('enterprise') + (a.enterpriseName ? ' · ' + a.enterpriseName : '') }))
  if (a.isKey) badges.push(el('span', { class: 'badge info', text: t('keyBadge') + (a.keyTail ? ' …' + a.keyTail : '') }))

  const routingToggle = el('button', {
    class: 'routing-toggle ' + (routingOn ? 'is-on' : 'is-off'),
    type: 'button',
    disabled: toggling,
    'aria-pressed': String(routingOn),
    'aria-label': t('routingToggleAria', { name: a.name }),
    title: routingOn ? t('routingOnTitle') : a.routingAutoDisabled ? t('sessionRevokedHint') : t('routingOffTitle'),
    on: {
      click: () => {
        if (state.togglingRouting.has(a.id)) return
        state.togglingRouting.add(a.id)
        post({ type: 'account.toggle', id: a.id, enabled: !routingOn })
        render()
      },
    },
  }, el('span', { class: 'routing-toggle-dot', 'aria-hidden': 'true' }), el('span', { text: toggling ? '…' : t(routingOn ? 'routingOnBtn' : 'routingOffBtn') }))

  const meta = []
  if (a.credits) {
    const updated = a.credits.at ? t('creditsUpdated', { time: fmtTime(a.credits.at) }) : undefined
    meta.push(el('span', updated ? { title: updated } : null, el('b', { text: String(a.credits.total) }), ' ' + t('credits')))
  } else if (a.isKey) meta.push(el('span', { text: t('keyNoCredits') }))
  const streakInCheckin = !a.isKey && accountCheckedToday(a) && a.checkin.outcome === 'claimed' && a.checkin.streak
  if (a.streak && !streakInCheckin) meta.push(el('span', { text: t('streak', { n: a.streak.days }) }))
  if (!a.isKey) meta.push(el('span', { class: accountCheckedToday(a) ? 'ok' : '', text: checkinText(a) }))
  if (a.expiresAt) meta.push(el('span', { text: t('tokenValidUntil', { time: fmtDate(a.expiresAt) }) }))
  else if (a.isKey && a.keyTail) meta.push(el('span', { text: t('keyTail', { tail: a.keyTail }) }))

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
  if (!a.isKey) {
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
  }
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
    { class: 'card account-card' + (!expired && !routingOn ? ' routing-disabled' : '') },
    el('div', { class: 'account-head' }, el('span', { class: 'account-name', text: a.name }), routingToggle,
      el('div', { class: 'account-badges' }, badges)),
    el('div', { class: 'account-meta' }, meta),
    el('div', { class: 'account-identity' }, el('span', { text: t('identityLabel') }), identityGroup),
    a.isKey ? null : el('p', { class: 'identity-hint', text: t(a.windowsCLI ? 'cliIdentityHint' : 'identityHint') }),
    renderWindowsCLI(a),
    a.lastError ? el('div', { class: 'account-error', text: a.lastError }) : null,
    accountBalanceReserved(a) ? el('p', { class: 'balance-reserve-hint', role: 'note', text: t('balanceReserveHint') }) : null,
    renderModelLimits(a),
    el('div', { class: 'account-actions' }, actions),
  )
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

function renderAccounts(panel) {
  const snap = state.snap
  const kids = []
  const accounts = snap.accounts
  const alive = accounts.filter((a) => !a.expired).length
  const routingActive = accounts.filter((a) => !a.expired && accountRoutingEnabled(a)).length
  const checked = accounts.filter(accountCheckedToday).length
  const credited = accounts.filter((a) => a.credits)
  const total = credited.reduce((sum, a) => sum + (Number(a.credits.total) || 0), 0)
  const used = snap.creditUsage
  const usedTotal = used && typeof used.total === 'number' && Number.isFinite(used.total) ? used.total : null
  const usedEst = used && typeof used.estimated === 'number' && Number.isFinite(used.estimated) ? used.estimated : 0
  const usedCount = used && typeof used.count === 'number' && Number.isFinite(used.count) ? used.count : 0
  const round2 = (n) => String(Math.round(n * 100) / 100)
  const usedSub = []
  if (usedCount > 0) usedSub.push(t('statUsedTodayCount', { n: usedCount }))
  if (usedEst > 0) usedSub.push(t('statUsedTodayEst', { n: round2(usedEst) }))
  const n = accounts.length
  const aliveShare = n > 0 ? alive / n : 0
  const checkedShare = n > 0 ? checked / n : 0
  const routeShare = alive > 0 ? routingActive / alive : 0
  const hourly = panelHourly(snap.live || [], snap.now || Date.now())

  kids.push(
    el(
      'div',
      { class: 'stats stats-5' },
      statCard(t('statAccounts'), String(n), [statBar([['accent', aliveShare], ['bad', 1 - aliveShare]])]),
      statCard(t('statAlive'), String(alive), [
        statBar([['ok', routeShare], ['idle', 1 - routeShare]]),
        alive > 0 ? el('div', { class: 'stat-sub', text: t('statRoutingSub', { n: routingActive }) }) : null,
      ]),
      statCard(t('statChecked'), checked + '/' + n, [statBar([['accent', checkedShare]])]),
      statCard(t('statCredits'), credited.length ? String(Math.round(total * 100) / 100) : '—', []),
      el('div', { class: 'stat stat-used', title: t('statUsedToday') },
        el('div', { class: 'stat-label', text: t('statUsedToday') }),
        el('div', { class: 'stat-value', text: usedTotal === null ? '—' : round2(usedTotal) }),
        statSpark(hourly),
        usedSub.length ? el('div', { class: 'stat-sub', text: usedSub.join(' · ') }) : null,
      ),
    ),
  )

  const busy = !!snap.busy
  const pinned = !(snap.settings && snap.settings.statusbarPin === false)
  const importing = state.importBusy || state.autoImportBusy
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
        class: 'btn ghost',
        type: 'button',
        disabled: busy || !alive,
        on: {
          click: () => post({ type: 'refresh.run' }),
        },
      }, icon('refresh', 14), el('span', { text: t('refreshAll') })),
      el('button', {
        class: 'btn',
        type: 'button',
        title: t('importAutoHint'),
        disabled: importing || state.exportBusy,
        on: {
          click: () => {
            if (state.autoImportBusy || state.importBusy || state.exportBusy) return
            state.autoImportBusy = true
            state.importFallbackNote = ''
            postDraft({ type: 'account.importAuto' })
            render()
          },
        },
      }, icon('upload', 14), el('span', { text: state.autoImportBusy ? t('importAutoBusy') : t('importAuto') })),
      el('button', {
        class: 'btn ghost',
        type: 'button',
        title: t('exportHint'),
        disabled: !accounts.length || state.exportBusy || importing,
        on: {
          click: () => {
            if (state.exportBusy || importing || !accounts.length) return
            state.exportBusy = true
            postDraft({ type: 'account.export' })
            render()
          },
        },
      }, icon('download', 14), el('span', { text: state.exportBusy ? t('exportBusy') : t('exportAll') })),
      el('button', {
        class: 'btn ghost',
        type: 'button',
        disabled: importing,
        on: {
          click: () => {
            state.showImportForm = !state.showImportForm
            if (!state.showImportForm) { state.importText = ''; state.importName = ''; state.importFallbackNote = '' }
            render()
          },
        },
      }, icon('upload', 14), el('span', { text: t('importAccount') })),
      el('button', {
        class: 'btn ghost',
        type: 'button',
        disabled: busy || state.startingLogin,
        on: {
          click: () => {
            state.showKeyForm = !state.showKeyForm
            render()
          },
        },
      }, icon('key', 14), el('span', { text: t('keyAdd') })),
      el('button', {
        class: 'btn ghost pin-toggle ' + (pinned ? 'is-on' : 'is-off'),
        type: 'button',
        role: 'switch',
        'aria-checked': String(pinned),
        'aria-label': t('pinComposer'),
        title: t('pinComposerHint'),
        on: { click: () => toggleStatusbarPin() },
      }, el('span', { class: 'pin-toggle-dot', 'aria-hidden': 'true' }), el('span', { text: t('pinComposer') })),
    ),
  )

  if (state.showImportForm) {
    // Import accounts: a local file is read in the page (FileReader) or credentials are pasted;
    // only the text goes to the script for parsing. Tokens never appear in logs or messages.
    const textArea = el('textarea', { class: 'input import-text', rows: '5', placeholder: t('importPlaceholder'), 'aria-label': t('importPaste'), spellcheck: 'false', autocomplete: 'off' })
    textArea.value = state.importText || ''
    const submitBtn = el('button', { class: 'btn primary', type: 'button', disabled: state.importBusy || state.autoImportBusy || !String(state.importText || '').trim(), on: { click: () => submitImport() } }, icon('check', 14), el('span', { text: state.importBusy ? t('importBusy') : t('importSubmit') }))
    textArea.addEventListener('input', () => {
      state.importText = textArea.value
      submitBtn.disabled = state.importBusy || state.autoImportBusy || !String(state.importText || '').trim()
    })
    const fileInput = el('input', { class: 'import-file', type: 'file', accept: '.json,.txt,application/json,text/plain', 'aria-label': t('importPick'), hidden: true })
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0]
      if (!file) return
      if (typeof FileReader === 'undefined') { showToast(t('importFail'), 'error'); return }
      const reader = new FileReader()
      reader.onload = () => {
        state.importText = String(reader.result || '')
        state.importName = String(file.name || '')
        state.importFallbackNote = ''
        if (!state.importText.trim()) showToast(t('importNoFile'), 'error')
        render()
      }
      reader.onerror = () => showToast(t('importFail'), 'error')
      reader.readAsText(file)
    })
    const submitImport = () => {
      const text = String(state.importText || '').trim()
      if (!text) { showToast(t('importEmpty'), 'error'); return }
      if (state.importBusy || state.autoImportBusy) return
      state.importBusy = true
      state.importFallbackNote = ''
      postDraft({ type: 'account.import', text: text, kind: 'file', name: state.importName || '' }, state.importText)
      render()
    }
    // Tier 3 (0.5.0): when the Kettu window allows the host file dialog, pick a path and let
    // the native companion read the file directly (bounded, read-only); the page's FileReader
    // stays as the fallback.
    const pickNativePath = () => {
      try {
        const req = typeof require === 'function' ? require : (typeof window !== 'undefined' && window.require ? window.require : null)
        const dialog = req && typeof req === 'function' ? req('electron').remote.dialog : null
        if (!dialog || typeof dialog.showOpenDialog !== 'function') return false
        dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON / text', extensions: ['json', 'txt'] }] }).then((res) => {
          const path = res && !res.canceled && res.filePaths && res.filePaths[0] ? String(res.filePaths[0]) : ''
          if (!path) return
          state.importBusy = true
          state.importFallbackNote = ''
          postDraft({ type: 'account.importPath', path: path }, state.importText)
          render()
        }).catch(() => { state.importBusy = false; showToast(t('importFail'), 'error') })
        return true
      } catch (e) {
        return false
      }
    }
    kids.push(el('div', { class: 'card import-card' },
      el('h2', { class: 'section-title', text: t('importTitle') }),
      el('p', { class: 'hint', text: t('importHint') }),
      state.importFallbackNote ? el('p', { class: 'hint import-fallback-note', text: state.importFallbackNote }) : null,
      el('div', { class: 'import-actions' },
        el('button', { class: 'btn', type: 'button', disabled: state.importBusy || state.autoImportBusy, on: { click: () => { if (!pickNativePath()) fileInput.click() } } }, icon('upload', 14), el('span', { text: state.importName ? state.importName : t('importPick') })),
        fileInput,
      ),
      textArea,
      el('div', { class: 'btn-row' },
        submitBtn,
        el('button', { class: 'btn ghost', type: 'button', disabled: state.importBusy, on: { click: () => { state.showImportForm = false; state.importText = ''; state.importName = ''; state.importFallbackNote = ''; render() } } }, el('span', { text: t('importCancel') })),
      ),
    ))
  }

  if (state.showKeyForm) {
    const keySiteSel = el('select', { class: 'input', 'aria-label': t('keySiteLabel') })
    keySiteSel.append(el('option', { value: 'workbuddy', text: t('liveChina'), selected: state.keySite === 'workbuddy' }))
    keySiteSel.append(el('option', { value: 'workbuddy-ai', text: t('liveIntl'), selected: state.keySite === 'workbuddy-ai' }))
    keySiteSel.addEventListener('change', () => { state.keySite = keySiteSel.value })
    const keyInput = el('input', {
      class: 'input', type: 'password', placeholder: t('keyPlaceholder'), 'aria-label': t('keyPlaceholder'),
      autocomplete: 'off', spellcheck: 'false', maxlength: '512', value: state.keyDraft,
    })
    keyInput.addEventListener('input', () => { state.keyDraft = keyInput.value })
    kids.push(el('div', { class: 'card key-card' },
      el('h2', { class: 'section-title', text: t('keyAddTitle') }),
      el('p', { class: 'hint', text: t('keyAddHint') }),
      el('div', { class: 'key-form' }, el('span', { class: 'key-label', text: t('keySiteLabel') }), keySiteSel, keyInput),
      el('div', { class: 'btn-row' },
        el('button', {
          class: 'btn primary', type: 'button', disabled: state.keySaving || !String(state.keyDraft || '').trim(),
          on: {
            click: () => {
              const key = String(state.keyDraft || '').trim()
              if (!key) return
              state.keySaving = true
              post({ type: 'key.add', site: state.keySite, key: key })
              state.keyDraft = ''
              state.showKeyForm = false
              state.keySaving = false
              render()
            },
          },
        }, icon('key', 14), el('span', { text: t('keySave') })),
        el('button', { class: 'btn ghost', type: 'button', on: { click: () => { state.showKeyForm = false; state.keyDraft = ''; render() } } }, el('span', { text: t('keyCancel') })),
      ),
    ))
  }

  if (snap.logins && snap.logins.length) {
    kids.push(el('h2', { class: 'section-title', text: t('pendingSection') }))
    for (const login of snap.logins) kids.push(renderLoginCard(login))
  }

  kids.push(el('h2', { class: 'section-title', text: t('accountSection') + ' · ' + accounts.length }))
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

function renderJobCard(job) {
  const card = el('div', { class: 'card' })
  card.append(
    el(
      'div',
      { class: 'job-state' },
      el('span', { class: 'badge ' + (job.state === 'done' ? 'success' : job.state === 'failed' ? 'danger' : job.state === 'running' ? 'info' : 'warning'), text: jobStateLabel(job) }),
      el('span', { class: 'hint', text: (job.kind === 'checkin' ? t('checkinJob') : t('refreshAll')) + ' · ' + (job.finishedAt ? fmtTime(job.finishedAt) : fmtTime(job.startedAt)) }),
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

function taskLabel(zh, en) { return lang() === 'en' ? en : zh }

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
    const count = accounts.filter(a => !a.authPaused && (!!a.intl || a.site === 'workbuddy-ai') === intl).length
    const site = el('div', { class: 'tc-site' }, el('strong', { text: t(intl ? 'liveIntl' : 'liveChina') + ' · ' + count }))
    if (!count) site.append(taskHint(taskLabel('无可用账号', 'No eligible accounts')))
    else for (const clock of settings.checkinTimes || []) {
      const current = next && snap.schedule.nextCheckin.clock === clock && taskDay(snap.schedule.nextCheckin.at) === taskDay(snap.now || Date.now())
      site.append(el('div', { class: 'tc-slot' + (current ? ' is-next' : '') }, el('strong', { text: clock }),
        taskHint(intl ? taskLabel('仅签到', 'Check-in only') : taskLabel('签到与奖励', 'Check-in & rewards'))))
    }
    body.append(site)
  }
  return taskPanel(taskLabel('今日定时', 'Today’s schedule'), taskHint(next || taskLabel('北京时间', 'Beijing time')), body)
}

function taskQueue(accounts) {
  const job = state.snap.job?.kind === 'checkin' ? state.snap.job : null
  const results = new Map((job?.results || []).map(r => [r.accountId, r]))
  const progress = el('div', { class: 'tc-progress' })
  const failures = el('div', { class: 'tc-list' })
  let count = 0
  for (const a of accounts) {
    const result = results.get(a.id)
    const status = a.authPaused ? taskLabel('鉴权暂停', 'Auth paused') : checkinText(a)
    progress.append(el('div', { class: 'tc-slot' }, el('strong', { text: a.name }), taskHint(a.siteShort || a.siteName), taskHint(status)))
    if (result ? !result.ok : a.checkin?.day === bjToday() && ['failed', 'blocked'].includes(a.checkin.outcome)) {
      count++
      failures.append(el('div', { class: 'tc-row' }, el('strong', { text: a.name }), taskHint(result?.text || status)))
    }
  }
  if (!accounts.length) progress.append(taskHint(taskLabel('没有匹配的个人账号', 'No matching personal accounts')))
  const settings = el('div', { class: 'tc-settings' })
  renderSettings(settings, 'checkin')
  return el('div', { class: 'tc-grid tc-queue' }, el('div', { class: 'tc-stack' },
    taskPanel(taskLabel('账号进度', 'Account progress'), taskHint(taskLabel('今日已签 ', 'Checked in today ') + accounts.filter(accountCheckedToday).length + '/' + accounts.length), progress),
    taskPanel(taskLabel('失败列表', 'Failures'), taskHint(job ? fmtTime(job.startedAt) : bjToday()), count ? failures : taskHint(taskLabel('暂无失败记录', 'No recorded failures')))),
  taskPanel(taskLabel('任务设置', 'Task settings'), null, settings))
}

function taskHistory(view) {
  if (view === 'records') return taskPanel(taskLabel('最近一次执行', 'Latest run'), null,
    state.snap.job ? renderJobCard(state.snap.job) : taskHint(taskLabel('暂无执行记录', 'No run recorded')))
  const entries = state.snap.log || []
  const list = el('div', { class: 'tc-list' })
  if (!entries.length) list.append(taskHint(taskLabel('暂无日志', 'No log entries')))
  for (const entry of entries) list.append(el('div', { class: 'tc-row' }, taskHint([fmtTime(entry.at), entry.accountName].filter(Boolean).join(' · ')), el('span', { text: entry.text })))
  return taskPanel(taskLabel('插件日志', 'Plugin log'), taskHint(String(entries.length)), list)
}

function renderTaskCenter(panel) {
  const eligible = state.snap.accounts.filter(a => !a.isKey && !a.enterprise && !a.expired)
  const search = el('input', { class: 'input task-search', type: 'search', placeholder: taskLabel('查找账号', 'Find account'), value: state.taskQuery || '' })
  const nav = el('div', { class: 'tc-tabs' })
  const content = el('div'), categories = el('div', { class: 'tc-grid' })
  function update() {
    const q = (state.taskQuery || '').trim().toLowerCase()
    const accounts = eligible.filter(a => (a.name + ' ' + a.siteName).toLowerCase().includes(q))
    content.replaceChildren(state.taskView === 'queue' ? taskQueue(accounts) : taskHistory(state.taskView))
    renderTasks(categories, accounts)
  }
  for (const [key, zh, en] of [['queue', '队列', 'Queue'], ['records', '执行记录', 'Runs'], ['log', '日志', 'Log']]) {
    const button = taskButton(taskLabel(zh, en), () => { state.taskView = key; render() })
    button.setAttribute('aria-pressed', String(state.taskView === key))
    nav.append(button)
  }
  search.addEventListener('input', () => { state.taskQuery = search.value; update() })
  update()
  panel.replaceChildren(el('div', { class: 'tc-stack' }, taskSchedule(eligible), el('div', { class: 'tc-tools' }, nav, search), content, categories))
}

function renderCheckin(accounts) {
  const rows = el('div', { class: 'tc-list' })
  if (!accounts.length) rows.append(taskHint(taskLabel('没有匹配的个人账号', 'No matching personal accounts')))
  for (const a of accounts) {
    const checked = accountCheckedToday(a)
    const at = checked && Number(a.checkin.at)
    const time = at && Number.isFinite(at) && Math.abs(at) < 8e15 ? new Date(at + 8 * 3600000).toISOString().slice(11, 16) : ''
    const status = checked ? taskLabel('已签到', 'Checked in') + (a.checkin.outcome === 'done' ? taskLabel(' · 确认于 ', ' · confirmed at ') : ' ') + time : taskLabel('今天未签到', 'Not checked in today')
    rows.append(el('div', { class: 'tc-row' }, el('div', {}, el('strong', { text: a.name }),
      taskHint([a.siteShort, status, a.authPaused && taskLabel('鉴权暂停', 'Auth paused')].filter(Boolean).join(' · ')))))
  }
  return taskPanel(taskLabel('签到', 'Check-in'), null, rows, 'tc-checkin')
}
// ---- render: provider ------------------------------------------------------

function providerStatus(p) {
  if (!p.enabled) return { text: t('providerOff'), cls: '' }
  if (!p.registered) {
    if (p.relayConflict) return { text: t('providerPortBusy'), cls: 'warning' }
    return { text: t('providerFailed'), cls: 'danger' }
  }
  if (p.placeholder === 'login') return { text: t('providerPlaceholderLogin'), cls: 'info' }
  if (p.placeholder === 'error') return { text: t('providerPlaceholderError'), cls: 'danger' }
  if (p.placeholder === 'no-model') return { text: t('providerPlaceholderNone'), cls: 'warning' }
  if (p.catalogStale) return { text: t('providerCatalogStale'), cls: 'warning' }
  return { text: t('providerRegistered'), cls: 'success' }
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
  if (m.images) kids.push(el('span', { class: 'mp-tag', text: t('modelTakesImages') }))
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
    el('p', { class: 'hint mp-hint', text: picked ? t('modelPickHint') : t('modelNonePicked') }),
  )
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
  smart: ['智能', 'Smart', '有余量账号中，积分最早到期优先', 'Available credit expiring soonest first'],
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

// Account routing: official catalogue data only (no user-supplied price / capacity / free facts).
// Rows are compact; order and weight are saved with the draft but only shown in manual mode
// (order decides the manual order; weight is kept at its default outside manual mode).
function renderRouting() {
  const zh = lang() === 'zh', snap = state.snap
  if (!state.routingDraft) state.routingDraft = JSON.parse(JSON.stringify((snap.settings || {}).routing || { mode: 'smart', accounts: {}, manual: {} }))
  const draft = state.routingDraft
  draft.accounts = draft.accounts || {}; draft.manual = draft.manual || {}
  const change = () => { state.routingDirty = true }
  const manual = draft.mode === 'manual'
  const card = el('section', { class: 'card routing-card' }, el('h2', { class: 'section-title', text: zh ? '多账号路由策略' : 'Account routing' }))
  const modes = el('div', { class: 'route-modes', role: 'group', 'aria-label': zh ? '路由模式' : 'Routing mode' })
  for (const [id, labels] of Object.entries(ROUTE_LABELS)) modes.append(el('button', { class: 'btn small ' + (draft.mode === id ? 'primary' : 'ghost'), type: 'button', 'aria-pressed': String(draft.mode === id), title: labels[zh ? 2 : 3], text: labels[zh ? 0 : 1], on: { click: () => { draft.mode = id; change(); render() } } }))
  card.append(modes, el('p', { class: 'hint', text: (ROUTE_LABELS[draft.mode] || ROUTE_LABELS.smart)[zh ? 2 : 3] }))
  card.append(el('p', { class: 'hint', text: t('routeModelNote') }))
  const sites = el('div', { class: 'route-groups' })
  card.append(sites)
  for (const site of ['workbuddy', 'workbuddy-ai']) {
    const accounts = snap.accounts.filter((a) => a.site === site)
    const group = el('section', { class: 'route-group' },
      el('h3', { class: 'route-site', text: (site === 'workbuddy' ? (zh ? '国内版' : 'China') : (zh ? '国际版' : 'International')) + ' · ' + accounts.length }))
    sites.append(group)
    if (manual) {
      const select = el('select', { class: 'input route-manual-select', 'aria-label': (zh ? '手动账号 ' : 'Manual account ') + site })
      select.append(el('option', { value: '', text: t('routeManualPick') }))
      for (const a of accounts) select.append(el('option', { value: a.id, text: a.name, selected: draft.manual[site] === a.id }))
      select.addEventListener('change', () => { draft.manual[site] = select.value; change() })
      group.append(el('label', { class: 'route-manual' }, el('span', { text: t('routeManualTitle') }), select))
    }
    for (const [index, a] of accounts.entries()) {
      if (!draft.accounts[a.id]) draft.accounts[a.id] = { enabled: true, order: index, weight: 1 }
      const opt = draft.accounts[a.id]
      delete opt.models
      const row = el('div', { class: 'route-account' })
      const enabled = el('input', { type: 'checkbox', checked: opt.enabled !== false, 'aria-label': (zh ? '启用 ' : 'Enable ') + a.name })
      enabled.addEventListener('change', () => { opt.enabled = enabled.checked; change() })
      const ua = a.userAgent || ''
      const uaText = ua ? (ua.length > 44 ? ua.slice(0, 43) + '…' : ua) : ''
      row.append(
        el('div', { class: 'route-account-main' },
          el('label', { class: 'route-account-title' }, enabled, el('strong', { text: a.name })),
          el('span', { class: 'hint route-account-bal', text: a.expired ? (zh ? '登录过期' : 'Expired') : a.credits && Number.isFinite(a.credits.total) ? (zh ? '余额 ' : 'Credit ') + a.credits.total : (zh ? '余额未知' : 'Credit unknown') }),
          accountBalanceReserved(a) ? el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }) : null,
          ua ? el('span', { class: 'route-account-ua', title: ua }, el('span', { class: 'route-account-ua-tag', text: t('liveRouteUa') }), el('span', { class: 'route-account-ua-val', text: uaText })) : null,
        ),
      )
      if (manual) {
        const number = (label, key, source, min, max) => {
          const input = el('input', { class: 'input', type: 'number', min: String(min), max: String(max), step: '1', value: source[key] === undefined ? String(min) : String(source[key]), 'aria-label': label + ' ' + a.name })
          input.addEventListener('input', () => { if (input.value !== '' && Number.isFinite(Number(input.value))) { source[key] = Number(input.value); change() } })
          return el('label', { class: 'route-field' }, el('span', { text: label }), input)
        }
        row.append(el('div', { class: 'route-account-fields' }, number(t('routeOrder'), 'order', opt, 0, 10000), number(t('routeWeight'), 'weight', opt, 1, 1000)))
      }
      group.append(row)
    }
  }
  card.append(el('p', { class: 'hint', text: manual ? t('routeManualNote') : t('routeNonManualNote') }))
  card.append(el('p', { class: 'hint', text: t('routingHint') }))
  card.append(el('div', { class: 'btn-row' },
    el('button', { class: 'btn primary', type: 'button', text: zh ? '保存路由策略' : 'Save routing', on: { click: () => { postDraft({ type: 'routing.save', routing: draft }, JSON.stringify(draft)) } } }),
    el('button', { class: 'btn ghost', type: 'button', text: t('resetDefaults'), on: { click: () => { state.routingDraft = { mode: 'smart', accounts: {}, manual: {} }; change(); render() } } })))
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

function taskCard(task, done) {
  const kids = []
  const reward = [task.rewardCredit != null ? t('tasksReward', { credit: String(task.rewardCredit) }) : '',
    task.rewardEnergy != null ? taskLabel('能量 ', 'Energy ') + task.rewardEnergy : '', task.rewardBuddy ? 'Buddy' : ''].filter(Boolean).join(' · ')
  kids.push(el('div', { class: 'task-card-head' },
    el('span', { class: 'task-name', text: task.name }),
    done ? taskHint(taskLabel('已完成', 'Completed')) : null,
    reward ? el('span', { class: 'task-reward', text: reward }) : null,
  ))
  if (!done && task.action === 'accept' && /chat|对话/i.test(task.code + task.name)) kids.push(el('span', { class: 'hint', text: taskLabel('接取后需本人对话', 'Requires a real conversation after acceptance') }))
  if (!done && Number(task.target) > 0) kids.push(el('div', { class: 'task-progress', text: t('tasksProgress', { current: String(task.current ?? '—'), target: String(task.target) }) }))
  if (task.endsAt) kids.push(el('span', { class: 'hint', text: taskLabel('截至 ', 'Until ') + fmtTime(task.endsAt) }))
  if (!done && task.action === 'progress') kids.push(el('span', { class: 'hint', text: task.pending ? taskLabel('结果待确认', 'Pending confirmation') : task.locked ? taskLabel('未解锁或已过期', 'Locked or expired') : taskLabel('需真人操作 · 在官方客户端完成后刷新', 'Complete in the official client, then refresh') }))
  if (!done && (task.action === 'accept' || task.action === 'claim')) {
    kids.push(taskHint(task.pending ? taskLabel('结果待核对', 'Pending verification') : task.action === 'claim' ? taskLabel('待领取', 'Ready to claim') : taskLabel('待接取', 'Available')))
  }
  return el('div', { class: 'task-card' + (done ? ' is-done' : '') }, ...kids)
}

const TASK_SECTIONS = {
  travel: ['猫猫旅行', 'Buddy travel'], box: ['Buddy 盲盒 · 开盒额度', 'Buddy boxes · quota'],
  streak: ['能量 · 抽奖 · 连登', 'Energy · lottery · streak'], benefits: ['日常福利', 'Benefits'],
  compensation: ['官方补偿', 'Official compensation'], campaign: ['运营活动', 'Campaigns'],
}

function rewardCard(item) {
  const labels = {
    gift: '新手礼包', cost: '单次能量', travel: '旅程', buddy: '当前 Buddy', destination: '目的地', quota: '开盒额度', energy: '能量', streak: '连登', tier: '兑换档位', heat: '活跃', lottery: '抽奖', compensation: '补偿', campaign: '活动任务', voucher: '券',
    campaign_starbucks_2026: '星巴克协作', campaign_reporter_2026: '记者节',
    credit: '积分', days: '天数', month: '本月天数', next: '下档', remaining: '剩余', cards: '补签卡', chances: '机会', affordable: '可开', limit: '单次上限', score: '活跃值', unused: '未使用',
    idle: '空闲', traveling: '旅行中', arrived: '到站待领', closed: '未开放', active: '进行中', claimable: '可领取', manual: '需真人操作', claimed: '已领取', locked: '未解锁', available: '可兑换', redeemed: '已兑换',
  }
  const label = key => taskLabel(labels[key] || key, key.replace(/_/g, ' '))
  const facts = []
  if (item.done) facts.push(t('tasksDone', { n: '' }))
  else if (item.type === 'voucher') facts.push(taskLabel('活动券仅查询', 'Campaign voucher · read only'))
  else if (item.pending) facts.push(taskLabel('待核对', 'Pending verification'))
  else if (item.disabled) facts.push(taskLabel('暂不可执行', 'Currently unavailable'))
  else if (item.state) facts.push(label(item.state))
  if (item.type === 'lottery') facts.push(label(item.enabled ? 'active' : 'closed'))
  if (item.limited) facts.push(taskLabel('已达今日上限', 'Daily limit reached'))
  if (item.target > 0) facts.push((item.progress ?? '—') + '/' + item.target)
  for (const key of ['days', 'month', 'next', 'remaining', 'credit', 'energy', 'cards', 'chances', 'affordable', 'limit', 'cost', 'score', 'unused']) {
    if (item[key] != null) facts.push(label(key) + ' ' + item[key])
  }
  if (item.start || item.end) facts.push(fmtTime(item.start) + ' → ' + fmtTime(item.end))
  return el('div', { class: 'task-card' }, el('strong', { text: [label(item.type), item.name].filter(Boolean).join(' · ') }),
    el('span', { class: 'task-progress', text: facts.join(' · ') || (item.name ? '' : taskLabel('状态未知', 'Unknown')) }))
}

function renderTasks(panel, accounts) {
  const rows = (state.snap.tasks?.accounts || []).filter(r => accounts.some(a => a.id === r.id && !a.authPaused))
  const ids = rows.map(r => r.id)
  const send = msg => {
    if (state.tasksBusy || state.snap.busy || !ids.length) return
    state.tasksBusy = true
    post({ accountIds: ids, ...msg })
    render()
  }
  const disabled = state.tasksBusy || state.snap.busy || !ids.length
  const head = (a, at) => el('div', { class: 'tc-row' }, el('strong', { text: a.name }),
    taskHint([a.siteName, at && fmtTime(at)].filter(Boolean).join(' · ')))
  const list = () => el('div', { class: 'tc-list' }, !ids.length && taskHint(taskLabel('没有匹配的国内个人账号', 'No matching personal China accounts')))
  const growth = list()
  const actions = taskButton(state.tasksBusy ? t('tasksBusy') + (state.taskProgress || '') : t('tasksRefresh'), () => send({ type: 'tasks.refresh', force: true }), disabled)
  for (const a of rows) {
    const card = el('div', { class: 'tc-account' }, head(a, a.at))
    if (a.error || a.stale) card.append(el('span', { class: 'account-error', text: a.error || taskLabel('请刷新任务', 'Refresh tasks') }))
    else if (!a.open.length && !a.done.length) card.append(taskHint(t('tasksEmpty')))
    for (const task of a.open) card.append(taskCard(task, false))
    for (const task of a.done) card.append(taskCard(task, true))
    growth.append(card)
  }
  const panels = [renderCheckin(accounts)]
  for (const [key, names] of Object.entries(TASK_SECTIONS)) {
    const section = ['compensation', 'campaign'].includes(key) ? 'benefits' : key
    const isTravel = section === 'travel'
    const body = list()
    const refresh = taskButton(isTravel ? taskLabel('刷新旅行', 'Refresh travel') : taskLabel('刷新', 'Refresh'),
      () => send({ type: 'tasks.refresh', section, force: true }), disabled)
    if (section === 'benefits') refresh.title = taskLabel('同步刷新福利、补偿和活动', 'Refresh benefits, compensation and campaigns together')
    for (const a of rows) {
      const s = a.sections?.[section] || {}, items = s.items || []
      const card = el('div', { class: 'tc-account' }, head(a, s.at))
      if (s.error) card.append(taskHint(s.error))
      if (s.blocked && !s.error) card.append(taskHint(taskLabel('状态已变化，请刷新', 'Status changed. Refresh to continue.')))
      if (s.pending?.length) card.append(el('span', { class: 'account-error', text: taskLabel('结果待核对，可刷新状态', 'Result pending. Refresh to check status.') }))
      const idle = items.some(i => i.type === 'travel' && i.state === 'idle')
      if (key === 'box' && items.length) {
        if (!idle) card.append(taskHint(taskLabel('未确认旅行空闲，暂不开盒', 'Travel not confirmed idle. Opening paused.')))
        if (!items.some(i => i.type === 'quota' && i.cost > 0)) card.append(taskHint(taskLabel('未确认单次能量费用，暂不可开盒', 'Energy cost unknown. Opening disabled.')))
      }
      if (isTravel && items.some(i => i.type === 'buddy' && !i.name)) card.append(taskHint(taskLabel('请在官方客户端核对 Buddy 和首次协议', 'Check your Buddy and agreement in the official client.')))
      let shown = 0
      items.forEach(item => {
        if (section === 'benefits') {
          const group = item.type === 'compensation' ? 'compensation' : (item.type === 'voucher' || item.type.startsWith('campaign')) ? 'campaign' : 'benefits'
          if (group !== key) return
        }
        if (['collection', 'buddy', 'destination'].includes(item.type) || (item.type === 'travel' && !isTravel)) return
        card.append(rewardCard(item))
        shown++
      })
      if (isTravel && items.some(i => i.type === 'destination' && i.action === 'depart')) {
        card.append(taskHint(taskLabel('空闲时随机派出', 'Random destination when idle')))
        shown++
      }
      if (!shown && !s.error) card.append(taskHint(state.tasksBusy ? t('tasksBusy') : key === 'benefits' && s.at
        ? taskLabel('未确认新手礼包资格，请在官方客户端查看', 'Check starter gift eligibility in the official client.') : taskLabel('暂无数据', 'No data')))
      body.append(card)
    }
    panels.push(taskPanel(taskLabel(...names), refresh, body, isTravel ? 'travel-section' : ''))
    if (isTravel) panels.push(taskPanel(taskLabel('成长任务', 'Growth tasks') + ' (' + ids.length + ')', actions, el('div', {}, taskHint(t('tasksHideNote')), growth)))
  }
  panel.replaceChildren(...panels)
}
function renderProvider(panel) {
  const snap = state.snap
  const kids = []
  const fwd = snap.forward || {}
  const stats = fwd.stats || {}
  const origin = (snap.relay && (snap.relay.preferredOrigin || snap.relay.origin)) || fwd.address || ''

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
  const settings = el('div', { class: 'provider-settings' })
  renderSettings(settings, 'models')
  const catalogs = el('div', { class: 'catalogs' })
  const media = el('div', { class: 'catalogs' })
  kids.push(settings, renderRouting())
  const sites = ['workbuddy', 'workbuddy-ai'].filter((id) => snap.providers[id])
  if (sites.length > 1) {
    const picker = el('div', { class: 'catalog-switch', role: 'group', 'aria-label': t('providerTitle') })
    const select = (id) => {
      state.catalogSite = id
      catalogs.setAttribute('data-selected', id)
      media.setAttribute('data-selected', id)
      for (const button of picker.children) button.setAttribute('aria-pressed', String(button.getAttribute('data-site') === id))
    }
    for (const id of sites) picker.append(el('button', {
      type: 'button', class: 'btn small', 'data-site': id, text: t(id === 'workbuddy' ? 'liveChina' : 'liveIntl'),
      on: { click: () => select(id) },
    }))
    select(state.catalogSite || sites[0])
    kids.push(picker)
  }
  kids.push(catalogs)
  for (const siteId of sites) {
    const p = snap.providers[siteId]
    const status = providerStatus(p)
    const card = el('article', { class: 'card provider-card', 'data-site': siteId })
    const spinning = state.refreshingSite === siteId
    // Manual catalogue refresh button right beside the injected status label.
    const refreshProvider = el('button', {
      class: 'btn small ghost provider-refresh' + (spinning ? ' spinning' : ''),
      type: 'button',
      disabled: spinning,
      'aria-label': t('refreshSite') + ' · ' + p.name,
      title: t('refreshSite'),
      on: {
        click: () => {
          if (state.refreshingSite) return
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
        el('span', { class: 'provider-name', text: p.name }),
        el('span', { class: 'provider-status' },
          el('span', { class: 'badge ' + status.cls, text: status.text }),
          refreshProvider,
        ),
      ),
    )
    const dl = el('dl', { class: 'kv' })
    dl.append(el('dt', { text: t('endpoint') }), el('dd', { class: 'mono', text: p.baseUrl }))
    if (p.registered && !p.placeholder) {
      dl.append(el('dt', { text: t('models') }), el('dd', { text: String(p.models) }))
    }
    if (p.enabled && p.registered && p.hasAccounts) {
      if (p.availableAt) dl.append(el('dt', { text: t('catalogAt') }), el('dd', { text: fmtTime(p.availableAt) + ' · ' + t('catalogTtlNote') }))
      if (p.catalogAttemptAt && p.catalogTtlMinutes) dl.append(el('dt', { text: t('catalogNext') }), el('dd', { text: fmtTime(p.catalogAttemptAt + p.catalogTtlMinutes * 60000) }))
    }
    card.append(dl)
    if (p.lastError && !p.needsRelayOrigin && !p.relayConflict && (p.placeholder === 'error' || p.catalogStale)) {
      card.append(
        el(
          'div',
          { class: 'account-error provider-error' },
          el('span', { text: t('failReason', { reason: p.lastError }) }),
          el('button', {
            class: 'btn small',
            type: 'button',
            disabled: !!snap.busy,
            on: {
              click: () => post({ type: 'provider.sync' }),
            },
          }, icon('refresh', 13), el('span', { text: t('retryCatalog') })),
        ),
      )
    } else if (p.lastError) card.append(el('div', { class: 'account-error', text: t('failReason', { reason: p.lastError }) }))
    if (p.needsRelayOrigin) card.append(el('div', { class: 'account-error provider-error' }, el('span', { text: t('relayOriginNeeded') })))

    if (p.available && p.available.length) card.append(el('p', { class: 'hint provider-fetch hint', text: t('providerFetchModelsHint') }))
    if (!p.enabled) {
      // Nothing to pick while provider injection is off.
    } else if (!p.hasAccounts) {
      card.append(el('p', { class: 'hint', text: t('modelLoginFirst') }))
    } else if (p.available && p.available.length) {
      if (p.catalogStale) card.append(el('p', { class: 'hint provider-stale-hint', text: t('modelCatalogStaleHint', { reason: p.catalogError || p.lastError }) }))
      card.append(el('div', { class: 'mp-slot', 'data-site': siteId }, renderModelPicker(siteId, p)))
    } else {
      card.append(
        el(
          'div',
          { class: 'provider-empty' },
          el('p', { class: 'hint', text: p.keyOnly ? t('providerKeyOnly') : p.placeholder === 'error' ? t('modelCatalogErrorHint') : t('modelCatalogEmpty') }),
          el('button', {
            class: 'btn small',
            type: 'button',
            disabled: !!snap.busy,
            on: {
              click: () => post({ type: 'provider.sync' }),
            },
          }, icon('refresh', 13), el('span', { text: t('syncCatalog') })),
        ),
      )
    }
    catalogs.append(card)
    if (p.media || p.services) {
      const nonChat = renderNonChatModels(p)
      nonChat.setAttribute('data-site', siteId)
      media.append(nonChat)
    }
  }
  if (media.childElementCount) kids.push(media)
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
  checkinTime: '09:05',
  notify: true,
  registerProviders: true,
  mediaCatalog: true,
  loginWarmupMinutes: 0,
}

function prefsFromSnapshot(snap) {
  const s = (snap && snap.settings) || {}
  return {
    checkinTime: String(s.checkinTime || PREF_DEFAULTS.checkinTime),
    notify: s.notify !== false,
    registerProviders: s.registerProviders !== false,
    mediaCatalog: s.mediaCatalog !== false,
    loginWarmupMinutes: Number(s.loginWarmupMinutes) > 0 ? Number(s.loginWarmupMinutes) : 0,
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
          state.prefsDirty = true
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
        state.prefsDirty = true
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
  if (section !== 'checkin') genCard.append(el('h2', { class: 'section-title', text: section === 'models' ? t('providerTitle') : t('settingsTitle') }))
  if (section === 'general') genCard.append(switchRow('notify', 'setNotify', 'setNotifyDesc'))
  if (section === 'models') {
    genCard.append(switchRow('registerProviders', 'setRegisterProviders', 'setRegisterProvidersDesc'))
    genCard.append(switchRow('mediaCatalog', 'providerMediaToggle', 'providerMediaToggleDesc'))
    const warmInput = el('input', { class: 'input', type: 'number', min: '0', max: '10080', step: '1', value: String(Number(draft.loginWarmupMinutes) || 0), 'aria-label': t('setLoginWarmup') })
    warmInput.addEventListener('input', () => {
      draft.loginWarmupMinutes = warmInput.value
      state.prefsDirtyKeys.add('loginWarmupMinutes')
      state.prefsDirty = true
    })
    genCard.append(el('div', { class: 'pref-row' },
      el('div', { class: 'pref-text' }, el('div', { class: 'pref-title', text: t('setLoginWarmup') }), el('div', { class: 'pref-desc', text: t('setLoginWarmupDesc') })),
      warmInput))
    kids.push(renderDeviceTokenCard(snap))
  }
  if (section === 'models') kids.push(genCard)

  const fields = section === 'checkin' ? ['checkinTime'] : section === 'models' ? ['registerProviders', 'mediaCatalog', 'loginWarmupMinutes'] : ['notify']
  const save = () => {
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
    state.prefsDirty = true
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
    const [access, keyCard, ...connection] = renderAccessSection(snap)
    kids.push(el('div', { class: 'settings-stack' }, genCard, keyCard), access, ...connection)
  }
  panel.replaceChildren.apply(panel, kids)
}

// ---- LAN access settings block (0.4.25; 0.4.26 fixed /workbuddy path + real LAN IP) ----

function renderAccessSection(snap) {
  const summary = (snap && snap.access) || {}
  const info = state.access
  const enabled = (snap && snap.access && snap.access.enabled === true) || (!snap && info && info.enabled === true)
  const lanIp = String((info && info.lanIp) || summary.lanIp || '')
  const hasLan = !!(info && info.lanIp && info.base && info.base.lan)
  const native = (info && info.native) || summary.native || (snap && snap.native) || null
  const reverse = (info && info.reverse) || summary.reverse || null
  const fixed = (info && info.fixed) || null
  const fixedOn = !!(fixed && fixed.active)
  const host = state.accessHost === 'lan' && hasLan ? 'lan' : 'loopback'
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
    const on = native.running === true
    card.append(el('div', { class: 'pref-row access-native-row' },
      el('div', { class: 'pref-text' },
        el('div', { class: 'pref-title', text: t('accessNativeLabel') }),
        el('div', { class: 'pref-desc access-native-state', text: on ? t('accessNativeOn').replace('{v}', String(native.version || (snap && snap.version) || '—')) + (native.hostname ? ' · ' + t('accessNativeHost').replace('{h}', String(native.hostname)) : '') : t('accessNativeOff') })),
    ))
  }
  // Editable access key: the key is shown here in the Settings page only.
  const shownKey = state.accessKeyDirty ? state.accessKeyDraft : (info && info.key ? info.key : '')
  const keyInput = el('input', {
    class: 'input access-key-input',
    type: state.accessShowKey ? 'text' : 'password',
    value: shownKey,
    placeholder: t('accessKeyPh'),
    'aria-label': t('accessKeyLabel'),
    autocomplete: 'off',
    spellcheck: 'false',
  })
  keyInput.addEventListener('input', () => { state.accessKeyDraft = keyInput.value; state.accessKeyDirty = true })
  const saveKey = () => {
    if (state.accessBusy) return
    const value = String(state.accessKeyDirty ? state.accessKeyDraft : (info && info.key) || '').trim()
    if (!/^[A-Za-z0-9._-]{8,64}$/.test(value)) { showToast(t('accessKeyInvalid'), 'error'); return }
    state.accessBusy = true
    postDraft({ type: 'access.save', key: value }, { field: 'key', value: state.accessKeyDraft })
  }
  const keyCard = el('section', { class: 'card pref-card key-settings' },
    el('h2', { class: 'section-title', text: t('accessKeyLabel') }),
    el('div', { class: 'pref-desc', text: t('accessKeyDesc') }),
    el('div', { class: 'access-key-row' },
      keyInput,
      el('button', { class: 'btn small ghost', type: 'button', on: { click: () => { if (state.accessKeyDirty) state.accessKeyDraft = keyInput.value; state.accessShowKey = !state.accessShowKey; render() } } }, el('span', { text: state.accessShowKey ? t('accessKeyHide') : t('accessKeyShow') })),
      el('button', { class: 'btn small primary', type: 'button', on: { click: saveKey } }, el('span', { text: t('accessKeySave') })),
      el('button', { class: 'btn small ghost', type: 'button', on: { click: () => { if (state.accessBusy) return; state.accessBusy = true; post({ type: 'access.regenerate' }) } } }, icon('refresh', 13), el('span', { text: t('accessKeyRegenerate') })),
    ))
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
    if (value) showToast(t('accessHostSaved'), 'ok')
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
    card.append(el('p', { class: 'hint access-hint', text: summary.running === false ? t('accessNotRunning') : t('bootLoading') }))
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
  kvRows.push(el('dt', { text: t('accessLanBase') }), el('dd', {},
    hasLan
      ? el('span', { class: 'mono access-url', text: fixedOn && fixed && fixed.lan ? fixed.lan : info.base.lan })
      : el('span', { class: 'access-row-note access-lan-missing', text: t('accessHostNoLan') }),
    copyBtn('base', 'lan', '', t('accessCopy') + ' ' + t('accessLanBase'), !hasLan)))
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
    if (fixedOn && fixed.loopback) {
      fixedRows.push(el('dt', { text: t('accessLoopbackBase') + ' · ' + t('accessFixedLabel') }), el('dd', {},
        el('span', { class: 'mono access-url access-fixed-loopback', text: fixed.loopback }), copyBtn('base', 'loopback', '', t('accessCopy') + ' ' + t('accessFixedLabel'), false, true)))
    }
    addresses.append(el('dl', { class: 'kv access-kv access-fixed-kv' }, ...fixedRows))
  }
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessKeyHint') }))
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessPathNote') }))
  addresses.append(el('p', { class: 'hint access-hint', text: t('accessAuthNote') }))
  if (!hasLan) addresses.append(el('p', { class: 'hint access-hint access-lan-missing', text: t('accessHostMissing') }))
  // Host switch + every endpoint URL on one shared port.
  const useFixed = state.accessFixedHost && fixedOn && hasLan
  const hostRow = el('div', { class: 'access-host-row' },
    el('div', { class: 'pref-title', text: t('accessEndpointsTitle') }),
    el('div', { class: 'access-host-switch' },
      el('button', { class: 'btn small' + (host === 'loopback' && !useFixed ? ' primary' : ' ghost'), type: 'button', on: { click: () => { state.accessHost = 'loopback'; state.accessFixedHost = false; render() } } }, el('span', { text: t('accessHostLoopback') })),
      el('button', { class: 'btn small' + (host === 'lan' && !useFixed ? ' primary' : ' ghost') + (hasLan ? '' : ' is-disabled'), type: 'button', disabled: !hasLan, title: hasLan ? lanIp : t('accessHostMissingShort'), on: { click: () => { if (!hasLan) return; state.accessHost = 'lan'; state.accessFixedHost = false; render() } } }, el('span', { text: t('accessHostLan') + (lanIp ? ' ' + lanIp : '') })),
      fixedOn && hasLan
        ? el('button', { class: 'btn small' + (useFixed ? ' primary' : ' ghost'), type: 'button', 'data-host': 'fixed', on: { click: () => { state.accessHost = 'lan'; state.accessFixedHost = true; render() } } }, el('span', { text: t('accessHostFixed') + (lanIp ? ' ' + lanIp : '') }))
        : null,
    ))
  const rows = useFixed
    ? ((info.fixedEndpoints && info.fixedEndpoints.lan) || []).map((r) => Object.assign({}, r, { fixed: true }))
    : ((info.endpoints && info.endpoints[host]) || [])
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

function renderDeviceTokenCard(snap) {
  const dt = (snap && snap.deviceToken) || {}
  const ready = dt.ready === true
  const clients = Array.isArray(dt.detected) ? dt.detected.map((d) => d.client || '').filter(Boolean) : []
  const card = el('div', { class: 'card pref-card device-token-card' })
  card.append(el('div', { class: 'pref-row' },
    el('div', { class: 'pref-text' },
      el('div', { class: 'pref-title', text: t('deviceTokenTitle') }),
      el('div', { class: 'pref-desc', text: ready ? t('deviceTokenSource', { source: dt.source || '—' }) + (dt.expiresAt ? ' · ' + t('deviceTokenExpires', { time: fmtTime(dt.expiresAt) }) : '') : t('deviceTokenNoClient') })),
    el('span', { class: 'badge ' + (ready ? 'success' : 'warning'), text: ready ? t('deviceTokenReady') : t('deviceTokenNotReady') })))
  if (clients.length) card.append(el('p', { class: 'hint', text: t('deviceTokenDetected', { clients: clients.join(' / ') }) }))
  if (!ready) card.append(el('p', { class: 'hint', text: clients.includes('workbuddy') ? t('deviceTokenGuideClient') : t('deviceTokenGuideInstall') }))
  if (dt.lastError) card.append(el('p', { class: 'hint device-token-error', text: t('deviceTokenGuideError', { reason: dt.lastError }) }))
  card.append(el('button', {
    class: 'btn small' + (ready ? ' ghost' : ' primary'),
    type: 'button',
    disabled: !!state.deviceTokenBusy,
    on: { click: () => { state.deviceTokenBusy = true; post({ type: 'deviceToken.refresh' }); render() } },
  }, el('span', { text: state.deviceTokenBusy ? t('deviceTokenWorking') : t('deviceTokenRefresh') })))
  return card
}

// ---- render: log -----------------------------------------------------------

function renderLog(panel) {
  const snap = state.snap
  const kids = []
  kids.push(
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('logTitle') + ' · ' + snap.log.length }),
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
    const list = el('div', { class: 'log-list', role: 'list', tabindex: '0', 'aria-label': t('logTitle') })
    const levels = lang() === 'zh' ? { ok: '成功', error: '错误', warn: '警告', info: '信息' }
      : { ok: 'Success', error: 'Error', warn: 'Warning', info: 'Info' }
    for (const entry of snap.log) {
      const d = new Date(entry.at || Date.now())
      const time = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
      list.append(el('div', { class: 'log-row ' + (entry.level || 'info'), role: 'listitem' },
        el('div', { class: 'record-copy' },
          el('strong', { text: [entry.accountName, time].filter(Boolean).join(' · ') }),
          el('span', { class: 'log-text', text: String(entry.text || '') })),
        el('span', { class: 'record-state', text: levels[entry.level] || entry.level || levels.info })))
    }
    kids.push(list)
  }
  const top = panel.querySelector('.log-list')?.scrollTop || 0
  panel.replaceChildren(el('section', { class: 'card log-card' }, ...kids))
  if (top) panel.querySelector('.log-list').scrollTop = top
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
  // User-Agent actually sent for this account: the built-in chat profile plus the selected
  // identity's relay UA from the live account list (full value in the tooltip).
  const liveAccounts = state.snap && Array.isArray(state.snap.accounts) ? state.snap.accounts : []
  const liveAccount = liveAccounts.find((a) => (a.id && row.accountId && a.id === row.accountId) || (a.name && a.name === row.accountName))
  if (row.localCLI) accountNode.append(el('div', { class: 'live-flow-ua', text: t('windowsCLI') }))
  else if (liveAccount && liveAccount.userAgent) accountNode.append(el('div', { class: 'live-flow-ua', title: liveAccount.userAgent }, el('span', { class: 'live-flow-ua-tag', text: t('liveRouteUa') }), el('span', { class: 'live-flow-ua-val', text: liveAccount.userAgent })))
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
  if (!u || (!callsTotal && !(Number(u.total) > 0) && !accounts.length && !models.length)) {
    kids.push(el('div', { class: 'card usage-empty' },
      el('span', { class: 'empty-icon' }, icon('chart', 20)),
      el('div', { class: 'empty-title', text: t('usageNoData') }),
      el('div', { class: 'empty-desc', text: t('usageNoDataDesc') }),
    ))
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
  const sources = u.sources && typeof u.sources === 'object' ? u.sources : {}
  const httpSrc = sources.http || { credits: 0, calls: 0 }
  const mcpSrc = sources.mcp || { credits: 0, calls: 0 }
  const srcTotal = (Number(httpSrc.calls) || 0) + (Number(mcpSrc.calls) || 0)
  if (srcTotal > 0) {
    const bar = el('span', { class: 'stat-bar', 'aria-hidden': 'true' })
    if (Number(httpSrc.calls) > 0) { const seg = el('span', { class: 'stat-bar-seg accent' }); seg.style.width = Math.round((Number(httpSrc.calls) / srcTotal) * 100) + '%'; bar.append(seg) }
    if (Number(mcpSrc.calls) > 0) { const seg = el('span', { class: 'stat-bar-seg ok' }); seg.style.width = Math.round((Number(mcpSrc.calls) / srcTotal) * 100) + '%'; bar.append(seg) }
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
  // 14-day history strip.
  const hist = Array.isArray(u.history) ? u.history : []
  if (hist.length > 1) {
    const max = hist.reduce((m, d) => Math.max(m, Number(d.total) || 0), 0)
    const strip = el('div', { class: 'usage-history', role: 'img', 'aria-label': t('usageHistoryTitle', { n: hist.length }) })
    for (const d of hist) {
      const v = Number(d.total) || 0
      const bar = el('span', { class: 'usage-history-bar' + (d.day === u.day ? ' now' : '') })
      bar.style.height = v > 0 && max > 0 ? Math.max(8, Math.round((v / max) * 100)) + '%' : '2px'
      strip.append(el('span', { class: 'usage-history-col', title: d.day + ' · ' + usageCreditsText(v) + ' · ' + t('usageCallsUnit', { n: Number(d.count) || 0 }) }, bar))
    }
    grid.append(el('section', { class: 'card usage-card' }, el('h3', { class: 'section-title', text: t('usageHistoryTitle', { n: hist.length }) }), strip))
  }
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
  const main = document.getElementById('main')
  if (main && main.querySelector('.boot-skeleton')) {
    const target = document.getElementById('panel-' + state.tab)
    if (target) {
      target.replaceChildren(el('div', { class: 'boot-skeleton', role: 'status', 'aria-live': 'polite' },
        el('span', { class: 'boot-skeleton-bar' }), el('span', { class: 'boot-skeleton-bar short' }),
        el('span', { class: 'boot-skeleton-text', text: t('bootLoading') })))
    }
  }
}

function render() {
  if (!state.snap) return
  renderHeader()
  renderTabs()
  renderJobBanner()
  renderAccounts(document.getElementById('panel-accounts'))
  renderUsage(document.getElementById('panel-usage'))
  renderTaskCenter(document.getElementById('panel-tasks'))
  renderProvider(document.getElementById('panel-provider'))
  renderSettings(document.getElementById('panel-settings'))
  renderLog(document.getElementById('panel-log'))
  renderLive(document.getElementById('panel-live'))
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
  state.dirty = { full: false, live: false, accounts: false, durations: false, usage: false }
  if (dirty.full) {
    render()
    return
  }
  if (dirty.durations) updateLiveDurations()
  if (dirty.accounts && state.tab === 'accounts') renderAccounts(document.getElementById('panel-accounts'))
  if (dirty.usage && state.tab === 'usage') renderUsage(document.getElementById('panel-usage'))
  if (dirty.live) renderLive(document.getElementById('panel-live'))
}

// ---- login polling ---------------------------------------------------------

function syncPolling() {
  const logins = (state.snap && state.snap.logins) || []
  const ids = new Set(logins.map((l) => l.id))
  for (const id of [...state.polling.keys()]) if (!ids.has(id)) state.polling.delete(id)
  for (const id of ids) if (!state.polling.has(id)) state.polling.set(id, 'waiting')
  if ((!logins.length || panelGate.isHidden()) && pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  } else if (logins.length && !pollTimer) {
    pollTimer = setInterval(pollOnce, 1500)
  }
}

let pollTimer = null
function pollOnce() {
  if (panelGate.isHidden()) return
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
        if (hidden) {
          panelGate.markRefresh()
          markPanelDirty([sameRows ? (creditsChanged && state.tab === 'accounts' ? 'accounts' : 'durations') : (state.tab === 'accounts' && creditsChanged ? 'full' : 'live')])
          break
        }
        if (usageChanged && state.tab === 'usage') markPanelDirty(['usage'])
        if (sameRows) {
          if (creditsChanged && state.tab === 'accounts') markPanelDirty(['accounts'])
          else markPanelDirty(['durations'])
        } else if (state.tab === 'accounts' && creditsChanged) markPanelDirty(['full'])
        else markPanelDirty(['live'])
      }
      break
    }
    case 'tasks.progress':
      state.taskProgress = msg.index + '/' + msg.total
      markPanelDirty(['full'])
      break
    case 'snapshot': {
      if (msg.saved === 'account.windowsCLI') msg.cliId ? state.changingCLI.delete(msg.cliId) : state.changingCLI.clear()
      if (String(msg.saved || '').startsWith('tasks.')) { state.tasksBusy = false; state.taskProgress = '' }
      state.snap = msg.data
      state.deviceTokenBusy = false
      state.liveRevision = null
      finishDraft(msg)
      state.refreshingSite = ''
      const lim = msg.data && msg.data.settings ? msg.data.settings.liveLimit : undefined
      if (!state.liveLimitDirty && lim !== undefined) state.liveLimitDraft = String(lim)
      state.startingLogin = false
      state.refreshing.clear()
      state.togglingRouting.clear()
      state.clearingLog = false
      if (!state.draftRequests['prefs.save']) state.savingPrefs = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      const fresh = prefsFromSnapshot(msg.data)
      if (!state.prefsDraft) state.prefsDraft = fresh
      else for (const key of Object.keys(fresh)) if (!state.prefsDirtyKeys.has(key)) state.prefsDraft[key] = fresh[key]
      if (!state.routingDirty) state.routingDraft = null
      syncPolling()
      // The snapshot only carries the secret-free LAN summary; fetch the full key + addresses
      // for the Settings page when the key tail changed (or on first open).
      const acc = msg.data && msg.data.access
      if (acc) {
        const tail = String(acc.keyTail || '')
        const mismatch = !state.access || !state.access.key || (!!tail && !String(state.access.key).endsWith(tail))
        // 0.5.0: also re-read the full access view when the fixed-address proxy state or the
        // detected LAN IP changed (e.g. the companion restarted or the proxy started/stopped).
        const fixedChanged = !!(state.access && acc.reverse && (!!acc.reverse.active !== !!(state.access.fixed && state.access.fixed.active)))
        const ipChanged = !!(state.access && acc.lanIp && state.access.lanIp && acc.lanIp !== state.access.lanIp)
        if (mismatch || state.accessKeyTail !== tail || fixedChanged || ipChanged) {
          state.accessKeyTail = tail
          state.accessRequested = true
          post({ type: 'access.get' })
        }
      }
      markPanelDirty(['full'])
      break
    }
    case 'access': {
      state.access = msg.data
      state.accessKeyTail = String((msg.data && msg.data.keyTail) || '')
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
    case 'login.started': {
      state.startingLogin = false
      if (!hidden) showToast(t('openedLogin'), 'ok')
      markPanelDirty(['full'])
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
      if (!hidden) showToast(msg.message || t('requestFailed'), 'error')
      break
    }
    case 'login.gone':
    case 'login.expired': {
      state.polling.clear()
      break
    }
    case 'toast': {
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!hidden) showToast(msg.message, msg.tone === 'ok' ? 'ok' : msg.tone === 'error' ? 'error' : '')
      break
    }
    case 'error': {
      if (msg.saved === 'account.windowsCLI') {
        if (msg.cliId) state.changingCLI.delete(msg.cliId)
        else state.changingCLI.clear()
        const cli = state.snap?.accounts?.find(a => a.id === msg.cliId)?.windowsCLI
        if (cli) delete cli.pending
        if (cli && msg.cliCode === 'cleanup') Object.assign(cli, { enabled: false, status: 'cleanup' })
      }
      state.tasksBusy = false
      state.taskProgress = ''
      for (const [type, req] of Object.entries(state.draftRequests)) {
        if (req.id !== msg.requestId) continue
        delete state.draftRequests[type]
        if (type === 'account.import' || type === 'account.importPath') state.importBusy = false
        if (type === 'account.importAuto') state.autoImportBusy = false
        if (type === 'account.export') state.exportBusy = false
      }
      state.refreshingSite = ''
      state.startingLogin = false
      state.refreshing.clear()
      state.togglingRouting.clear()
      state.clearingLog = false
      if (!state.draftRequests['prefs.save']) state.savingPrefs = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      const message = msg.saved === 'account.windowsCLI' && lang() === 'en' ? t(cliStatusKey(msg.cliCode) || 'cliCheckFailed') : msg.message
      if (!hidden) showToast(message || t('requestFailed'), 'error')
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
  state.tab = tab
  if (!state.snap) { renderBoot(); return }
  if (tab === 'live') panelGate.requestLivePoll()
  if (tab === 'accounts') requestAccountsAutoRefresh()
  if (tab === 'tasks' && !state.tasksBusy) post({ type: 'tasks.refresh', force: false, includeTravel: true })
  render()
  const nav = document.getElementById('tabs'), button = document.getElementById('tab-' + tab)
  if (button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = button.offsetLeft + button.offsetWidth - nav.clientWidth + 12
  else if (button.offsetLeft < nav.scrollLeft) nav.scrollLeft = button.offsetLeft
}

for (const name of PANEL_TABS) {
  document.getElementById('tab-' + name).addEventListener('click', () => switchTab(name))
}

document.getElementById('refresh-btn').addEventListener('click', () => {
  if (!state.snap) { post({ type: 'hello' }); return }
  if (state.snap.accounts.some((a) => !a.expired)) post({ type: 'refresh.run' })
  else post({ type: 'snapshot' })
})

// The script does not know that a page opened, so the page speaks first.
// Paint the chrome and a loading placeholder immediately, before the snapshot arrives.
if (typeof location !== 'undefined' && /[?&]tab=checkin(?:&|$)/.test(location.search)) state.tab = 'tasks'
applyPanelTheme()
renderBoot()
post({ type: 'hello' })
requestAccountsAutoRefresh()

// A page may miss broadcasts while closed; live polling only runs while visible.
let livePollTimer = null
function startLivePollTimer() {
  if (livePollTimer !== null) return
  livePollTimer = setInterval(() => {
    if (state.tab === 'live') panelGate.requestLivePoll()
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
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
    return
  }
  // Apply the latest hidden update once, then at most one refresh (live tab / missed pushes).
  if (state.themeDirty) { state.themeDirty = false; applyPanelTheme() }
  panelGate.onVisible()
  syncPolling()
  startLivePollTimer()
  if (state.tab === 'accounts') requestAccountsAutoRefresh()
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', onPanelVisibilityChange)
}
if (!panelGate.isHidden()) startLivePollTimer()
