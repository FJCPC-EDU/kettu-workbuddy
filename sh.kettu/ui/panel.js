// kettu-workbuddy panel — runs inside Kettu's custom view frame.
// It has no network and no storage of its own: everything goes through
// kettu.postMessage / kettu.onMessage to the plugin script (src/70-panel.js).
// All text from the script is inserted with textContent, never as HTML.

const STR = {
  zh: {
    liveModel: '模型', liveStatus: '状态', liveTime: '时间', liveElapsed: '耗时', liveResult: '结果', liveUsage: '↑输入 ↓输出',
    refresh: '刷新',
    tabAccounts: '账号', tabUsage: '用量',
    codebuddyLogin: '登录 CodeBuddy', codebuddyCancel: '取消登录', codebuddyCancelling: '正在取消…',
    codebuddyIntro: '在官方授权页完成一次登录即可使用。',
    codebuddyAdd: '添加更多账号', codebuddyAddHint: '在浏览器中选择另一个账号授权。不同账号可并行处理请求，会话彼此隔离。',
    codebuddyWaiting: '等待浏览器授权', codebuddyWaitingHint: '请在浏览器中完成 CodeBuddy 登录，授权后本页会自动更新。',
    codebuddyWaitingAccount: '请在浏览器中登录「{name}」对应的 CodeBuddy 账号。',
    codebuddyUnavailable: '本机官方 CodeBuddy CLI 暂不可用。请检查安装后刷新。',
    codebuddyLoginError: 'CodeBuddy 登录失败，请重试。', codebuddyCancelError: '取消登录失败，请重试。',
    codebuddyReady: '可用', codebuddySignedIn: '已登录', codebuddyRequired: '待登录', codebuddyError: '登录失败',
    codebuddyLink: '历史记录已保留。请登录对应的 CodeBuddy 账号继续使用。',
    codebuddyRequests: '模型请求由本机官方 CodeBuddy CLI 处理。图片输入取决于模型和账号权限。工具调用由调用方执行并回传结果。',
    tabLive: '实时', liveAll: '全部', liveDone: '成功', liveFailed: '失败', liveRunning: '进行中', liveLimited: '限流', liveClear: '清空记录', liveEmpty: '还没有请求记录', liveRecent: '最近', liveTotal: '最近请求', liveCredits: '积分', liveNoCredits: '积分未返回', liveDelta: '余额差估算', liveUpstream: '上游返回', liveDetails: '请求详情', livePrepare: '准备', liveRoute: '路由', liveOpen: '上游连接', liveResponse: '响应中', liveComplete: '完成', liveHeaders: '等待响应头', liveInterrupted: '已中断', liveTokens: '输入 / 输出 / 总 tokens', liveSummary: '消息 / 工具 / max tokens', liveEnded: '结束时间', liveExpired: '鉴权失败', liveChina: '国内版', liveIntl: '国际版', livePending: '待路由',
    liveRouteTitle: '请求路由', liveRouteClient: 'KETTU / 客户端', liveRouteModel: '模型', liveRouteSite: '服务', liveRouteAccount: '账号', liveRouteResult: '结果', liveRoutePick: '选择一条请求查看路由、耗时拆解与上下文组成', liveRouteResolved: '解析为 {model}',
    liveLimitLabel: '保留条数', liveLimitHint: '实时页最多保留最近多少条请求记录（{min}–{max}），默认 200；修改后立即生效并保存。', liveLimitApply: '应用', liveLimitRange: '请输入 {min}–{max} 之间的整数', liveLimitSaved: '实时记录将保留最近 {n} 条', liveLimitUnit: '条',
    usageTabTitle: '今日用量', usageTabHint: '按北京时间统计账号和模型的用量。积分来自请求回执或余额差估算，未返回的积分不计入合计。', usageAccountsTitle: '按账号', usageModelsTitle: '按模型', usageKindsTitle: '按类型', usageSourceTitle: '来源',
    usageTotalCredits: '今日积分', usageTotalCalls: '调用次数', usageTotalTokens: 'Tokens', usageMediaCredits: '非聊天模型积分', usageMediaCalls: '非聊天调用', usageEstimated: '含估算 {n}', usageNoData: '今日还没有消耗记录', usageNoDataDesc: '请求完成后，这里会按账号和模型汇总用量。', usageNoCredits: '未返回积分', usageCallsUnit: '{n} 次', usageTokensUnit: '{n} tok', usageCreditsUnit: '{n} 积分', usageEstTag: '估', usageSourceHttp: '本机 HTTP', usageSourceMcp: 'MCP', usageHistoryTitle: '最近 {n} 天', usageModelMedia: '非聊天', usageKindChat: '聊天', usageKindImage: '图片', usageKindVideo: '视频', usageKindTts: '语音合成', usageKindAsr: '语音转写', usageKindEmbedding: '嵌入', usageKindMessages: 'Messages', usageKindResponses: 'Responses', usageCreditHintModel: '模型积分 + 调用次数 + tokens', usageCreditHintAccount: '账号积分 + 调用次数',

    liveKpiTotal: '请求数', liveKpiSuccess: '成功', liveKpiFailed: '失败', liveKpiRunning: '进行中', liveKpiRate: '成功率', liveKpiAvg: '平均耗时', liveKpiCredits: '累计积分',
    liveHourTitle: '最近 24 小时请求', liveHourTip: '{h}:00 · 成功 {ok} · 失败 {fail}', liveModelMix: '模型分布', liveModelCalls: '{n} 次', liveModelOther: '其他 {n} 个', liveModelEmpty: '暂无可统计的模型请求', liveChartRows: '最近 {n} 条记录', statSparkTip: '{h}:00 · {n} 次请求',
    liveTimingTitle: '时间花在哪里', liveTimingDetail: '阶段明细', liveTimingPrepare: '准备 / 路由', liveTimingOpen: '上游连接', liveTimingFirstByte: '首字节', liveTimingStream: '流式输出', liveTimingTotal: '完成（总耗时）', liveTimingMissing: '该记录没有阶段耗时（旧版本记录）', liveTimingFailed: '失败', liveTimingWaiting: '进行中',
    liveContextTitle: '上下文窗口', liveCtxSystem: '系统提示词', liveCtxTools: '工具定义', liveCtxToolResults: '工具结果', liveCtxConversation: '对话内容', liveCtxEstimated: '估算', liveCtxEmpty: '暂无上下文统计', liveCtxTotal: '估算总量', liveCtxUpstream: '上游 prompt_tokens', liveCtxMeta: '{messages} 条消息 · {tools} 个工具', liveCtxPrivacy: '仅记录各分类估算 token 数与条数，不保存对话正文。',
    pinComposer: '固定到输入框下方',
    pinComposerHint: '在输入框下方显示积分和用量',
    tabProvider: '模型',
    tabLog: '记录',
    headlineNone: '未添加账号',
    headline: '{alive}/{total} 个账号可用',
    statAccounts: '账号',
    statAlive: '可用',
    statCredits: '上次记录的总余额',
    statUsedToday: '今日已用积分（合计）', statUsedTodayEst: '含估算 {n}', statUsedTodayCount: '{n} 次',
    bootLoading: '正在加载…',
    routeManualTitle: '手动指定账号', routeManualPick: '请选择账号', routeOrder: '顺序', routeWeight: '权重',
    refreshSite: '刷新模型目录', refreshSiteBusy: '刷新中…', injectedLabel: '{name} 已注入', notInjectedLabel: '{name} 未注入',
    accountSection: '账号',
    cancel: '取消',
    noAccountsTitle: '还没有账号',
    remove: '移除', confirmRemove: '确认移除', removing: '正在移除…',
    removeWarning: '确定从插件移除「{name}」？这会停止该账号的请求并清理插件保存的本机登录，不会注销其他客户端。',
    credits: '积分',
    creditsUpdated: '上次记录 {time}',
    routingOnBtn: '路由已启用',
    routingOffBtn: '路由已停用',
    routingToggleAria: '切换账号 {name} 的会话路由',
    routingOnTitle: '停用会话路由并保留登录',
    routingOffTitle: '启用会话路由',
    modelLimitUpstreamTag: '上游限额', modelLimitUpstreamTagTitle: '上游已提示该模型额度用满；本地统计未到时按满值显示', modelLimitUpstreamFullNote: '上游提示已用满', modelLimitUpstreamNote: '上游额度用满', modelLimitCalls: '{n} 次调用',
    modelLimitsLabel: '有限额模型', modelLimitEstimated: '估算', modelLimitEstimatedTitle: '额度按本机使用记录与实测上限估算，不是上游给出的数值', modelLimitQuotaDaily: '日额度 {quota}', modelLimitQuotaWindow: '{hours} 小时额度 {quota}', modelLimitUsed: '已用 {used}', modelLimitResetAt: '{time} 重置', modelLimitUpstreamReset: '上游重置 {time}', modelLimitUpstreamFull: '上游额度用满', modelLimitReservePaused: '已暂停路由（保留 5%）',
    enterprise: '企业',
    routingHint: '不同账号可并行处理请求。每个会话请使用各自固定的 conversation_id，每轮发送完整历史。',
    providerTitle: '模型供应商',
    providerHint: '目录中列出的模型需由当前账号获准使用。',
    providerRegistered: '已注入',
    providerNotRegistered: '未注入',
    relayOriginNeeded: '请在 Kettu 插件设置中确认本机回环地址。',
    providerPlaceholderLogin: '已注入（等待登录）',
    providerPlaceholderNone: '已注入（未勾选模型）',
    providerPlaceholderError: '已注入（模型目录读取失败）',
    providerCatalogStale: '已注入（目录刷新失败）',
    providerPortBusy: '端口被占用',
    providerOff: '未启用',
    providerFailed: '注入失败',
    models: '已注入模型',
    catalogAt: '目录读取',
    retryCatalog: '重试',
    endpoint: '接口地址',
    syncCatalog: '同步模型目录',
    providerEfforts: '推理档位',
    modelCatalogEmpty: '尚未读取到模型目录。请检查账号状态后点「同步模型目录」重试。',
    modelCatalogErrorHint: '未能读取 CodeBuddy 模型目录。',
    modelCatalogStaleHint: '刷新失败，当前显示上次读取的目录。',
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
    modelTakesImages: '图片输入',
    modelEfforts: '推理 {n} 档',
    modelCustom: '企业',
    context: '上下文',
    modelSaved: '模型选择已保存',
    modelSelectNone: '未选择任何模型（Kettu 将只看到占位模型）',
    modelLoginFirst: '请在「账号」页登录 CodeBuddy 后选择模型。',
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
    secAccess: '局域网访问',
    accessEnable: '允许局域网设备访问（偏好开关）',
    accessEnableDesc: '默认关闭。打开后伴随程序在本机局域网 IPv4 的固定端口上提供无随机段的固定地址（仍需用户密钥），离线时也可用宿主开关控制是否放行局域网：建议同时打开本开关和 Kettu 插件页「它自己能做什么 / What it may do on its own」中的「允许局域网访问 / Allow from your local network」（宿主开关仅控制 Kettu 监听器自身绑定 0.0.0.0，脚本读不到它）。',
    accessKeySavedToast: '已更新局域网访问设置',
    balanceReserveBadge: '预留 20 积分 · 已暂停路由',
    balanceReserveHint: '余额低于 20 积分，后续请求不再路由到这个账号；充值或余额回到 20 以上后自动恢复。',
    accessHostSavedToast: '已保存本机局域网 IP',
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
    accessPortDesc: '沿用现有本机监听端口。',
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
    accessEndpointsTitle: '模型接口',
    accessNotRunning: '本机转发监听尚未启动，地址会在启动后显示。',
    accessKeyMissing: '还没有生成密钥，点击「重新生成」创建。',
    setRegisterProviders: '在 Kettu 中启用模型供应商',
    setRegisterProvidersDesc: '关闭后从 Kettu 的模型供应商列表中移除，账号登录和用量记录保留。',
    saveSettings: '保存设置',
    resetDefaults: '恢复默认',
    settingsSaved: '设置已保存',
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
    codebuddyLogin: 'Sign in to CodeBuddy', codebuddyCancel: 'Cancel sign-in', codebuddyCancelling: 'Cancelling…',
    codebuddyIntro: 'Sign in once on the official page in your browser to get started.',
    codebuddyAdd: 'Add another account', codebuddyAddHint: 'Choose another account in the browser. Accounts can run in parallel and keep their sessions separate.',
    codebuddyWaiting: 'Waiting for browser approval', codebuddyWaitingHint: 'Finish signing in to CodeBuddy in your browser. This page will update automatically.',
    codebuddyWaitingAccount: 'Sign in to the CodeBuddy account for “{name}” in your browser.',
    codebuddyUnavailable: 'The official CodeBuddy CLI is unavailable on this computer. Check the installation and refresh.',
    codebuddyLoginError: 'CodeBuddy sign-in failed. Try again.', codebuddyCancelError: 'Could not cancel sign-in. Try again.',
    codebuddyReady: 'Ready', codebuddySignedIn: 'Signed in', codebuddyRequired: 'Sign-in required', codebuddyError: 'Sign-in failed',
    codebuddyLink: 'Your history is saved. Sign in to the matching CodeBuddy account to continue.',
    codebuddyRequests: 'The official CodeBuddy CLI on this computer handles model requests. Image input depends on the model and your account permissions. The calling client runs tools and returns the results.',
    tabLive: 'Live', liveAll: 'All', liveDone: 'Succeeded', liveFailed: 'Failed', liveRunning: 'Running', liveLimited: 'Rate limited', liveClear: 'Clear records', liveEmpty: 'No requests yet', liveRecent: 'Latest', liveTotal: 'Recent requests', liveCredits: 'Credits', liveNoCredits: 'Credits not returned', liveDelta: 'Balance estimate', liveUpstream: 'From upstream', liveDetails: 'Request details', livePrepare: 'Preparing', liveRoute: 'Routing', liveOpen: 'Opening upstream', liveResponse: 'Responding', liveComplete: 'Completed', liveHeaders: 'Waiting for headers', liveInterrupted: 'Interrupted', liveTokens: 'Input / output / total tokens', liveSummary: 'Messages / tools / max tokens', liveEnded: 'Ended at', liveExpired: 'Authentication failed', liveChina: 'China', liveIntl: 'International', livePending: 'Awaiting route',
    liveRouteTitle: 'Request route', liveRouteClient: 'KETTU / Client', liveRouteModel: 'Model', liveRouteSite: 'Service', liveRouteAccount: 'Account', liveRouteResult: 'Result', liveRoutePick: 'Select a request to inspect its route, timing and context', liveRouteResolved: 'Resolved to {model}',
    liveLimitLabel: 'Rows to keep', liveLimitHint: 'How many recent request records the Live tab keeps ({min}–{max}), default 200. Takes effect and saves immediately.', liveLimitApply: 'Apply', liveLimitRange: 'Enter an integer between {min} and {max}', liveLimitSaved: 'Live records now keep the latest {n}', liveLimitUnit: 'rows',
    usageTabTitle: 'Usage today', usageTabHint: 'Daily account and model usage follows Beijing time. Credit totals include reported charges and balance estimates, excluding unknown amounts.', usageAccountsTitle: 'By account', usageModelsTitle: 'By model', usageKindsTitle: 'By kind', usageSourceTitle: 'Source',
    usageTotalCredits: 'Credits today', usageTotalCalls: 'Calls', usageTotalTokens: 'Tokens', usageMediaCredits: 'Non-chat credits', usageMediaCalls: 'Non-chat calls', usageEstimated: 'incl. est. {n}', usageNoData: 'No usage yet today', usageNoDataDesc: 'Usage appears here by account and model as requests finish.', usageNoCredits: 'No credit returned', usageCallsUnit: '{n} calls', usageTokensUnit: '{n} tok', usageCreditsUnit: '{n} credits', usageEstTag: 'est', usageSourceHttp: 'Local HTTP', usageSourceMcp: 'MCP', usageHistoryTitle: 'Last {n} days', usageModelMedia: 'Non-chat', usageKindChat: 'Chat', usageKindImage: 'Image', usageKindVideo: 'Video', usageKindTts: 'Text to speech', usageKindAsr: 'Speech to text', usageKindEmbedding: 'Embedding', usageKindMessages: 'Messages', usageKindResponses: 'Responses', usageCreditHintModel: 'credits + calls + tokens', usageCreditHintAccount: 'credits + calls',

    liveKpiTotal: 'Requests', liveKpiSuccess: 'Succeeded', liveKpiFailed: 'Failed', liveKpiRunning: 'Running', liveKpiRate: 'Success rate', liveKpiAvg: 'Avg duration', liveKpiCredits: 'Total credits',
    liveHourTitle: 'Requests in the last 24 h', liveHourTip: '{h}:00 · {ok} ok · {fail} failed', liveModelMix: 'Model mix', liveModelCalls: '{n} calls', liveModelOther: '{n} more', liveModelEmpty: 'No model requests to chart yet', liveChartRows: 'last {n} rows', statSparkTip: '{h}:00 · {n} calls',
    liveTimingTitle: 'Where the time went', liveTimingDetail: 'Stage breakdown', liveTimingPrepare: 'Prepare / route', liveTimingOpen: 'Upstream connect', liveTimingFirstByte: 'First byte', liveTimingStream: 'Streaming', liveTimingTotal: 'Completed (total)', liveTimingMissing: 'No stage timings for this record (older version)', liveTimingFailed: 'failed', liveTimingWaiting: 'in progress',
    liveContextTitle: 'Context window', liveCtxSystem: 'System prompt', liveCtxTools: 'Tool definitions', liveCtxToolResults: 'Tool results', liveCtxConversation: 'Conversation', liveCtxEstimated: 'Estimated', liveCtxEmpty: 'No context statistics', liveCtxTotal: 'Estimated total', liveCtxUpstream: 'Upstream prompt_tokens', liveCtxMeta: '{messages} messages · {tools} tools', liveCtxPrivacy: 'Only estimated token counts per category are stored; message text is never saved.',
    pinComposer: 'Pin under composer',
    pinComposerHint: 'Show credits and usage under the composer',
    tabProvider: 'Models',
    tabLog: 'Log',
    headlineNone: 'No account yet',
    headline: '{alive}/{total} accounts ready',
    statAccounts: 'Accounts',
    statAlive: 'Ready',
    statCredits: 'Last known balance',
    statUsedToday: 'Credits used today', statUsedTodayEst: 'incl. est. {n}', statUsedTodayCount: '{n} req',
    bootLoading: 'Loading…',
    routeManualTitle: 'Manual account', routeManualPick: 'Select an account', routeOrder: 'Order', routeWeight: 'Weight',
    refreshSite: 'Refresh catalogue', refreshSiteBusy: 'Refreshing…', injectedLabel: '{name} injected', notInjectedLabel: '{name} not injected',
    accountSection: 'Accounts',
    cancel: 'Cancel',
    noAccountsTitle: 'No accounts yet',
    remove: 'Remove', confirmRemove: 'Confirm removal', removing: 'Removing…',
    removeWarning: 'Remove “{name}” from the plugin? This stops its requests and clears its plugin-managed sign-in on this computer. Other clients stay signed in.',
    credits: 'credits',
    creditsUpdated: 'Last recorded {time}',
    routingOnBtn: 'Routing on',
    routingOffBtn: 'Routing off',
    routingToggleAria: 'Toggle chat routing for {name}',
    routingOnTitle: 'Turn off chat routing and stay signed in',
    routingOffTitle: 'Turn on chat routing',
    modelLimitUpstreamTag: 'upstream limit', modelLimitUpstreamTagTitle: 'Upstream reported this model\'s quota reached; shown full even before the local count gets there', modelLimitUpstreamFullNote: 'upstream reported full', modelLimitUpstreamNote: 'upstream full', modelLimitCalls: '{n} calls',
    modelLimitsLabel: 'Limited models', modelLimitEstimated: 'est.', modelLimitEstimatedTitle: 'Quota is estimated from local usage against a measured cap, not a value reported upstream', modelLimitQuotaDaily: 'Daily quota {quota}', modelLimitQuotaWindow: '{hours}h quota {quota}', modelLimitUsed: 'used {used}', modelLimitResetAt: 'resets {time}', modelLimitUpstreamReset: 'upstream reset {time}', modelLimitUpstreamFull: 'upstream quota reached', modelLimitReservePaused: 'routing paused (5% kept)',
    enterprise: 'Enterprise',
    routingHint: 'Different accounts can handle requests in parallel. Use a distinct, stable conversation_id per session and send its full history each turn.',
    providerTitle: 'Model providers',
    providerHint: 'Access to each listed model depends on your account permissions.',
    providerRegistered: 'Injected',
    providerNotRegistered: 'Not injected',
    relayOriginNeeded: 'Confirm the loopback address in Kettu’s plugin settings.',
    providerPlaceholderLogin: 'Injected (waiting for sign-in)',
    providerPlaceholderNone: 'Injected (no model ticked)',
    providerPlaceholderError: 'Injected (catalogue read failed)',
    providerCatalogStale: 'Injected (catalogue refresh failed)',
    providerPortBusy: 'Port busy',
    providerOff: 'Off',
    providerFailed: 'Injection failed',
    models: 'Injected models',
    catalogAt: 'Catalogue read',
    retryCatalog: 'Retry',
    endpoint: 'Endpoint',
    syncCatalog: 'Sync catalogue',
    providerEfforts: 'Reasoning levels',
    modelCatalogEmpty: 'No model catalogue has been read yet. Check the account and click "Sync catalogue" to retry.',
    modelCatalogErrorHint: 'Could not read the CodeBuddy model catalogue.',
    modelCatalogStaleHint: 'Refresh failed. Showing the last saved catalogue.',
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
    modelTakesImages: 'Image input',
    modelEfforts: 'Reasoning {n} levels',
    modelCustom: 'Enterprise',
    context: 'Context',
    modelSaved: 'Model selection saved',
    modelSelectNone: 'No model selected (Kettu only sees a placeholder model)',
    modelLoginFirst: 'Sign in to CodeBuddy on the Accounts tab to select models.',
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
    accessFixedOff: 'Available with LAN access enabled and the companion running at http://<LAN-IP>:<port>/workbuddy/v1/…',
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
    accessPathNote: 'The fixed LAN path is /workbuddy (for example /workbuddy/v1/models). Existing listener addresses still work. Keep their random path private.',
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
    accessPortDesc: 'Uses the existing local listener port.',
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
    accessEndpointsTitle: 'Model endpoints',
    accessNotRunning: 'The local relay listener is not running yet; addresses appear once it starts.',
    accessKeyMissing: 'No key yet — click "Regenerate" to create one.',
    setRegisterProviders: 'Enable the model provider in Kettu',
    setRegisterProvidersDesc: 'Turning this off removes the provider from Kettu. Accounts stay signed in and usage records are kept.',
    saveSettings: 'Save settings',
    resetDefaults: 'Restore defaults',
    settingsSaved: 'Settings saved',
    logTitle: 'Run log',
    logEmpty: 'Nothing logged yet.',
    clearLog: 'Clear log',
    logUnknownAccount: 'System',
    close: 'Close',
    requestFailed: 'Request failed',
  },
}

const ICONS = {
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.7"/><path d="M20 5v6h-6"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  login: '<path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4"/><path d="M10 8l4 4-4 4M14 12H3"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
}

// ---- visibility / burst gate -------------------------------------------------
// Shared by panel refresh triggers (live polling and message-driven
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
  liveLimitDraft: '',
  refreshingSite: '',
  login: null,
  loginError: '',
  removing: '',
  togglingRouting: new Set(),
  clearingLog: false,
  confirmRemove: '',
  providerDraft: null,
  // LAN access (0.4.25): full key + addresses arrive in the `access` reply to `access.get`.
  access: null,
  accessHost: 'loopback',
  accessKeyDraft: '',
  accessKeyDirty: false,
  accessShowKey: false,
  accessRequested: '',
  accessBusy: false,
  // 0.4.26: the computer's LAN IPv4 typed in the Settings block (saved to prefs.access.lanIp).
  accessLanIpDraft: '',
  accessLanIpDirty: false,
  // 0.5.0: host switch also offers the fixed-address proxy (no random segment) when active.
  accessFixedHost: true,
  routingDraft: null,
  routingDirty: false,
  draftRequests: {},
  draftSequence: 0,
  liveRevision: null,
  savingModels: false,
  modelQuery: {},
  modelFilter: {},
  themeDirty: true,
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
    if (state.providerDraft === pending.stamp) state.providerDraft = null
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

// A legacy browser session alone never qualifies. Only fall back to a restored
// CLI grant for older snapshots that predate the CodeBuddy fields.
function codebuddyStatus(a) {
  if (state.login?.id && state.login.id === a.id) return 'pending'
  if (a.codebuddy || state.snap.codebuddy) {
    if (a.codebuddy?.status === 'error') return 'error'
    return a.codebuddy?.status === 'ready' && a.codebuddy.enabled === true ? 'ready' : 'login'
  }
  const grant = a.windowsCLI
  return grant?.enabled === true && (!grant.status || grant.status === 'verified') ? 'ready' : 'login'
}

function accountAvailable(a) {
  return state.snap.codebuddy?.available !== false && codebuddyStatus(a) === 'ready' &&
    accountRoutingEnabled(a) && !accountBalanceReserved(a)
}

function syncLogin(snap) {
  // A terminal login error can arrive before the next snapshot. Keep the
  // waiting indicator and the cancellation action on the same local state.
  const pending = snap.accounts.find(a => a.codebuddy?.status === 'pending' || (!snap.codebuddy && !a.codebuddy && a.windowsCLI?.pending))
  if (pending || snap.codebuddy?.pending) {
    if (!state.login) state.loginError = ''
    state.login = { id: pending?.id || state.login?.id || '', cancelling: !!state.login?.cancelling }
    state.confirmRemove = ''
  } else {
    if (state.login || state.loginError === 'codebuddyCancelError') state.loginError = ''
    state.login = null
  }
}

// ---- render: header & tabs -------------------------------------------------

function renderHeader() {
  const snap = state.snap
  document.getElementById('version').textContent = snap ? 'v' + snap.version : 'v…'
  document.getElementById('title').textContent = 'CodeBuddy'
  const headline = document.getElementById('headline')
  if (!snap) headline.textContent = '…'
  else if (!snap.accounts.length) headline.textContent = t('headlineNone')
  else headline.textContent = t('headline', { alive: snap.accounts.filter(accountAvailable).length, total: snap.accounts.length })

  const refresh = document.getElementById('refresh-btn')
  refresh.title = t('refresh')
  refresh.setAttribute('aria-label', t('refresh'))
  refresh.replaceChildren(icon('refresh', 16))
}

const PANEL_TABS = ['accounts', 'usage', 'provider', 'settings', 'log', 'live']

function renderTabs() {
  const snap = state.snap
  const tabs = [
    ['accounts', 'user', 'tabAccounts', snap ? snap.accounts.length : 0],
    ['usage', 'chart', 'tabUsage', 0],
    ['provider', 'layers', 'tabProvider', snap?.providers?.workbuddy?.registered ? 1 : 0],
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

// ---- render: accounts ------------------------------------------------------

function loginButton(account) {
  const unavailable = state.snap.codebuddy?.available === false
  const id = account?.id
  return el('button', {
    class: 'btn codebuddy-login ' + (account ? 'small' : 'primary'), type: 'button',
    disabled: unavailable || !!state.login || !!state.removing,
    'aria-label': account ? t('codebuddyLogin') + ' · ' + account.name : t('codebuddyLogin'),
    on: { click: () => {
      if (state.login || state.removing || unavailable) return
      state.confirmRemove = ''
      state.loginError = ''
      state.login = { id: id || '', cancelling: false }
      post(id ? { type: 'codebuddy.login', id } : { type: 'codebuddy.login' })
      renderAccounts(document.getElementById('panel-accounts'))
      document.querySelector('.codebuddy-cancel')?.focus()
    } },
  }, icon('login', 14), el('span', { text: t('codebuddyLogin') }))
}

function renderLoginCard() {
  const { accounts, codebuddy } = state.snap
  const login = state.login
  const target = login && accounts.find(a => a.id === login.id)
  const title = t(login ? 'codebuddyWaiting' : accounts.length ? 'codebuddyAdd' : 'noAccountsTitle')
  const hint = login ? (target ? t('codebuddyWaitingAccount', { name: target.name }) : t('codebuddyWaitingHint'))
    : t(codebuddy?.available === false ? 'codebuddyUnavailable' : accounts.length ? 'codebuddyAddHint' : 'codebuddyIntro')
  const action = login ? el('button', {
    class: 'btn codebuddy-cancel', type: 'button', disabled: login.cancelling,
    text: t(login.cancelling ? 'codebuddyCancelling' : 'codebuddyCancel'),
    on: { click: () => {
      if (!state.login || state.login.cancelling) return
      state.login.cancelling = true
      state.loginError = ''
      post({ type: 'codebuddy.cancel' })
      renderAccounts(document.getElementById('panel-accounts'))
    } },
  }) : loginButton()
  return el('section', { class: 'card login-card' },
    el('div', { class: 'login-head', role: 'status' },
      el('h2', { class: 'section-title' }, login && el('span', { class: 'pulse', 'aria-hidden': 'true' }), title),
      el('p', { class: 'hint login-status', text: hint })),
    action,
    state.loginError ? el('div', { class: 'account-error', role: 'alert', text: t(state.loginError) }) : null)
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

/** An unknown balance does not count as zero. */
function accountBalanceReserved(a) {
  const total = a.credits && typeof a.credits.total === 'number' && Number.isFinite(a.credits.total) ? a.credits.total : null
  return total !== null && total < 20
}

function routingToggle(a) {
  const routingOn = accountRoutingEnabled(a)
  const toggling = state.togglingRouting.has(a.id)
  return el('button', {
    class: 'routing-toggle ' + (routingOn ? 'is-on' : 'is-off'), type: 'button',
    disabled: toggling || state.removing === a.id,
    'aria-pressed': String(routingOn), 'aria-label': t('routingToggleAria', { name: a.name }),
    title: t(routingOn ? 'routingOnTitle' : 'routingOffTitle'),
    on: { click: () => {
      if (state.togglingRouting.has(a.id)) return
      state.togglingRouting.add(a.id)
      post({ type: 'account.toggle', id: a.id, enabled: !routingOn })
      render()
    } },
  }, el('span', { class: 'routing-toggle-dot', 'aria-hidden': 'true' }), el('span', { text: toggling ? '…' : t(routingOn ? 'routingOnBtn' : 'routingOffBtn') }))
}

function accountActions(a, status) {
  const row = el('div', { class: 'account-actions' })
  if (state.confirmRemove === a.id) {
    row.append(
      el('p', { class: 'remove-warning', role: 'alert', text: t('removeWarning', { name: a.name }) }),
      el('button', { class: 'btn small', type: 'button', text: t('cancel'), on: { click: () => { state.confirmRemove = ''; render() } } }),
      el('button', { class: 'btn small danger', type: 'button', text: t('confirmRemove'), on: { click: () => {
        if (state.confirmRemove !== a.id || state.login || state.removing) return
        state.confirmRemove = ''
        state.removing = a.id
        post({ type: 'account.remove', id: a.id })
        render()
      } } }))
    return row
  }
  if (status === 'login' || status === 'error') row.append(loginButton(a))
  row.append(el('button', {
    class: 'btn small ghost account-remove', type: 'button', disabled: !!state.login || !!state.removing,
    text: t(state.removing === a.id ? 'removing' : 'remove'),
    on: { click: () => {
      if (state.login || state.removing) return
      state.confirmRemove = a.id
      render()
    } },
  }))
  return row
}

function renderAccountCard(a) {
  const status = codebuddyStatus(a)
  const signedIn = status === 'ready'
  const available = accountAvailable(a)
  const badge = signedIn ? (available ? 'codebuddyReady' : 'codebuddySignedIn')
    : status === 'pending' ? 'codebuddyWaiting' : status === 'error' ? 'codebuddyError' : 'codebuddyRequired'
  const tone = available ? 'success' : signedIn ? 'info' : status === 'pending' ? 'accent' : status === 'error' ? 'danger' : 'warning'
  const badges = [el('span', { class: 'badge codebuddy-status ' + tone, text: t(badge) })]
  const reserved = signedIn && accountBalanceReserved(a)
  if (reserved) badges.push(el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }))
  if (a.enterprise) badges.push(el('span', { class: 'badge info', text: t('enterprise') + (a.enterpriseName ? ' · ' + a.enterpriseName : '') }))
  const meta = []
  if (Number.isFinite(a.credits?.total)) {
    meta.push(el('span', null, el('b', { text: String(a.credits.total) }), ' ' + t('credits')))
    if (a.credits.at) meta.push(el('span', { text: t('creditsUpdated', { time: fmtTime(a.credits.at) }) }))
  }
  return el('article', { class: 'card account-card' + (signedIn && !accountRoutingEnabled(a) ? ' routing-disabled' : '') },
    el('div', { class: 'account-head' }, el('span', { class: 'account-name', text: a.name }),
      signedIn ? routingToggle(a) : null, el('div', { class: 'account-badges' }, badges)),
    meta.length ? el('div', { class: 'account-meta' }, meta) : null,
    status === 'login' ? el('p', { class: 'hint account-link-hint', text: t('codebuddyLink') }) : null,
    status === 'error' ? el('div', { class: 'account-error', role: 'alert', text: a.codebuddy.error || t('codebuddyLoginError') }) : null,
    reserved ? el('p', { class: 'balance-reserve-hint', role: 'note', text: t('balanceReserveHint') }) : null,
    renderModelLimits(a), accountActions(a, status))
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
  const kids = [renderLoginCard()]
  const accounts = snap.accounts
  const signedIn = accounts.filter(a => codebuddyStatus(a) === 'ready').length
  const alive = accounts.filter(accountAvailable).length
  const credited = accounts.filter(a => Number.isFinite(a.credits?.total))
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
  const signedShare = n > 0 ? signedIn / n : 0
  const routeShare = signedIn > 0 ? alive / signedIn : 0
  const hourly = panelHourly(snap.live || [], snap.now || Date.now())

  if (n) kids.push(
    el(
      'div',
      { class: 'stats stats-5' },
      statCard(t('statAccounts'), String(n)),
      statCard(t('codebuddySignedIn'), String(signedIn), [statBar([['accent', signedShare], ['idle', 1 - signedShare]])]),
      statCard(t('statAlive'), String(alive), [statBar([['ok', routeShare], ['idle', 1 - routeShare]])]),
      statCard(t('statCredits'), credited.length ? String(Math.round(total * 100) / 100) : '—', []),
      el('div', { class: 'stat stat-used', title: t('statUsedToday') },
        el('div', { class: 'stat-label', text: t('statUsedToday') }),
        el('div', { class: 'stat-value', text: usedTotal === null ? '—' : round2(usedTotal) }),
        statSpark(hourly),
        usedSub.length ? el('div', { class: 'stat-sub', text: usedSub.join(' · ') }) : null,
      ),
    ),
  )

  const pinned = snap.settings?.statusbarPin !== false
  if (n) {
    kids.push(el('div', { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('accountSection') }),
      el('button', {
        class: 'btn ghost pin-toggle ' + (pinned ? 'is-on' : 'is-off'),
        type: 'button',
        role: 'switch',
        'aria-checked': String(pinned),
        'aria-label': t('pinComposer'),
        title: t('pinComposerHint'),
        on: { click: () => toggleStatusbarPin() },
      }, el('span', { class: 'pin-toggle-dot', 'aria-hidden': 'true' }), el('span', { text: t('pinComposer') })),
    ))
    const cards = el('div', { class: 'cards' })
    for (const a of accounts) cards.append(renderAccountCard(a))
    kids.push(cards)
  }
  kids.push(el('p', { class: 'hint codebuddy-requests', text: t('codebuddyRequests') }))
  panel.replaceChildren.apply(panel, kids)
}

function providerStatus(p, signedIn) {
  if (!p.enabled) return { text: t('providerOff'), cls: '' }
  if (!p.registered) {
    if (p.relayConflict) return { text: t('providerPortBusy'), cls: 'warning' }
    return { text: t('providerFailed'), cls: 'danger' }
  }
  if (!signedIn || p.placeholder === 'login') return { text: t('providerPlaceholderLogin'), cls: 'info' }
  if (p.placeholder === 'error') return { text: t('providerPlaceholderError'), cls: 'danger' }
  if (p.placeholder === 'no-model') return { text: t('providerPlaceholderNone'), cls: 'warning' }
  if (p.catalogStale) return { text: t('providerCatalogStale'), cls: 'warning' }
  return { text: t('providerRegistered'), cls: 'success' }
}

function needsRelayConfirm(snap) {
  const provider = snap?.providers?.workbuddy
  return snap?.relay?.blocked || (provider?.enabled && provider.relayConflict)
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
  smart: ['智能', 'Smart', '优先选择空闲且近期成功使用该模型的账号。', 'Prefer idle accounts that have used this model successfully recently.'],
  order: ['顺序', 'Order', '按顺序依次使用，不可用换下一个', 'Try accounts in order, skip unavailable ones'],
  drain: ['用完再换', 'Drain', '持续使用当前账号，恢复的前者不抢回', 'Stay until unavailable; no switch back on recovery'],
  'pace-drain': ['均衡用完', 'Pace drain', '按余额/距到期小时选中后持续使用', 'Select by credit per remaining hour, then stay'],
  rotate: ['轮询', 'Rotate', '新会话轮流分配，续聊保留原账号。', 'Rotate accounts for new conversations and keep follow-ups on the same account.'],
  usage: ['余量最多', 'Usage', '已知剩余额度最多优先', 'Most known remaining credit first'],
  pace: ['均衡', 'Pace', '余额/距最近积分到期小时优先', 'Most credit per hour until credit expiry'],
  weight: ['权重', 'Weight', '1–1000 平滑加权轮询', 'Smooth weighted round robin, weights 1–1000'],
  fast: ['最快', 'Fast', '近期真实流式首字节/输出速度，定期探索未知账号', 'Recent real stream latency/output speed; explore unknowns'],
  cheap: ['最便宜', 'Cheap', '目录倍率最低优先，未知最后', 'Lowest catalogue rate first; unknown last'],
  expiring: ['免费将到期', 'Expiring', '免费促销最早到期，再付费智能', 'Free promotion expiring first, then paid smart'],
  'free-cheap': ['免费再低价', 'Free cheap', '免费优先，再按目录倍率', 'Free first, then catalogue rate'],
  fit: ['刚好装下', 'Fit', '目录上下文窗口能装下请求的最小值', 'Smallest catalogue context window that fits the request'],
  free: ['免费优先', 'Free', '仅以目录免费标记或促销判断', 'Catalogue free flags or live promotions only'],
  manual: ['手动', 'Manual', '只使用指定的账号。', 'Use only the selected account.'],
}

// Keep the stored site key for routing, model choices and existing client URLs.
// Older catalogue and balance policies are still named in historical live rows.
const ROUTE_MODES = ['smart', 'order', 'drain', 'rotate', 'weight', 'fast', 'manual']

function renderRouting() {
  const zh = lang() === 'zh', snap = state.snap
  const current = snap.settings?.routing || {}
  if (!state.routingDraft) state.routingDraft = { mode: current.mode || 'smart', manual: current.manual?.workbuddy || '', accounts: {} }
  const draft = state.routingDraft
  const change = () => { state.routingDirty = true }
  const manual = draft.mode === 'manual'
  const card = el('section', { class: 'card routing-card' }, el('h2', { class: 'section-title', text: zh ? '多账号路由策略' : 'Account routing' }))
  const modes = el('div', { class: 'route-modes', role: 'group', 'aria-label': zh ? '路由模式' : 'Routing mode' })
  for (const id of ROUTE_MODES) {
    const labels = ROUTE_LABELS[id]
    modes.append(el('button', {
      class: 'btn small ' + (draft.mode === id ? 'primary' : 'ghost'), type: 'button',
      'aria-pressed': String(draft.mode === id), title: labels[zh ? 2 : 3], text: labels[zh ? 0 : 1],
      on: { click: () => { draft.mode = id; change(); render() } },
    }))
  }
  const description = ROUTE_MODES.includes(draft.mode) ? ROUTE_LABELS[draft.mode][zh ? 2 : 3]
    : (zh ? '已保留原有策略 · ' : 'Saved policy · ') + (ROUTE_LABELS[draft.mode]?.[zh ? 0 : 1] || draft.mode)
  card.append(modes, el('p', { class: 'hint', text: description }))
  const accounts = snap.accounts.filter(a => codebuddyStatus(a) === 'ready')
  const group = el('section', { class: 'route-group' },
    el('h3', { class: 'route-site', text: t('codebuddySignedIn') + ' · ' + accounts.length }))
  if (manual) {
    const select = el('select', { class: 'input route-manual-select', 'aria-label': t('routeManualTitle') })
    select.append(el('option', { value: '', text: t('routeManualPick') }))
    for (const a of accounts) select.append(el('option', {
      value: a.id, text: a.name, selected: draft.manual === a.id, disabled: !accountRoutingEnabled(a),
    }))
    select.addEventListener('change', () => { draft.manual = select.value; change(); render() })
    group.append(el('label', { class: 'route-manual' }, el('span', { text: t('routeManualTitle') }), select))
  }
  for (const [index, a] of accounts.entries()) {
    const row = el('div', { class: 'route-account' },
      el('div', { class: 'route-account-main' },
        el('strong', { class: 'route-account-title', text: a.name }),
        accountBalanceReserved(a) ? el('span', { class: 'badge warning balance-reserve-badge', text: t('balanceReserveBadge'), title: t('balanceReserveHint') }) : null))
    if (draft.mode === 'order' || draft.mode === 'weight') {
      const weighted = draft.mode === 'weight'
      const key = weighted ? 'weight' : 'order'
      const label = t(weighted ? 'routeWeight' : 'routeOrder')
      const input = el('input', { class: 'input', type: 'number', min: weighted ? '1' : '0', max: weighted ? '1000' : '10000',
        step: '1', value: draft.accounts[a.id]?.[key] ?? current.accounts?.[a.id]?.[key] ?? (weighted ? 1 : index), 'aria-label': label + ' ' + a.name })
      input.addEventListener('input', () => {
        if (!input.value || !Number.isFinite(Number(input.value))) return
        draft.accounts[a.id] = { ...draft.accounts[a.id], [key]: Number(input.value) }
        change()
      })
      row.append(el('label', { class: 'route-field' }, el('span', { text: label }), input))
    }
    row.append(routingToggle(a))
    group.append(row)
  }
  if (accounts.length) card.append(group)
  else card.append(el('p', { class: 'hint', text: t('modelLoginFirst') }))
  const valid = !manual || accounts.some(a => a.id === draft.manual && accountRoutingEnabled(a))
  const save = () => {
    // Merge only edits to the visible accounts. Keep retired accounts, other
    // site choices and the latest independent changes to routing switches.
    const routing = { mode: draft.mode, accounts: { ...current.accounts }, manual: { ...current.manual, workbuddy: draft.manual } }
    for (const [order, a] of accounts.entries()) {
      const opt = draft.accounts[a.id]
      if (!opt && (routing.accounts[a.id] || accountRoutingEnabled(a))) continue
      routing.accounts[a.id] = { order, weight: 1, ...routing.accounts[a.id], ...opt, enabled: accountRoutingEnabled(a) }
    }
    postDraft({ type: 'routing.save', routing }, JSON.stringify(draft))
  }
  card.append(el('p', { class: 'hint', text: t('routingHint') }))
  card.append(el('div', { class: 'btn-row' },
    el('button', { class: 'btn primary', type: 'button', disabled: !valid, text: zh ? '保存路由策略' : 'Save routing', on: { click: save } }),
    el('button', { class: 'btn ghost', type: 'button', text: t('resetDefaults'), on: { click: () => {
      state.routingDraft = { mode: 'smart', manual: '', accounts: {} }
      accounts.forEach((a, order) => { state.routingDraft.accounts[a.id] = { order, weight: 1 } })
      change()
      render()
    } } })))
  return card
}

function renderProvider(panel) {
  const snap = state.snap
  const kids = []
  const fwd = snap.forward || {}
  const signedIn = snap.accounts.some(a => codebuddyStatus(a) === 'ready')
  const canRefresh = signedIn && snap.codebuddy?.available !== false && !state.refreshingSite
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
        disabled: !canRefresh,
        on: {
          click: () => post({ type: 'provider.sync' }),
        },
      }, icon('refresh', 14), el('span', { text: t('syncCatalog') })),
    ),
  )
  kids.push(el('p', { class: 'hint', text: t('providerHint') }))
  const settings = el('div', { class: 'provider-settings' }, renderProviderSettings())
  const catalogs = el('div', { class: 'catalogs' })
  kids.push(settings, renderRouting(), catalogs)
  const siteId = 'workbuddy'
  const p = snap.providers?.[siteId]
  if (p) {
    const status = providerStatus(p, signedIn)
    const card = el('article', { class: 'card provider-card', 'data-site': siteId })
    const spinning = state.refreshingSite === siteId
    // Manual catalogue refresh button right beside the injected status label.
    const refreshProvider = el('button', {
      class: 'btn small ghost provider-refresh' + (spinning ? ' spinning' : ''),
      type: 'button',
      disabled: !canRefresh,
      'aria-label': t('refreshSite') + ' · CodeBuddy',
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
        el('span', { class: 'provider-name', text: 'CodeBuddy' }),
        el('span', { class: 'provider-status' },
          el('span', { class: 'badge ' + status.cls, text: status.text }),
          refreshProvider,
        ),
      ),
    )
    const dl = el('dl', { class: 'kv' })
    if (signedIn && p.registered && !p.placeholder && Number.isFinite(p.models)) {
      dl.append(el('dt', { text: t('models') }), el('dd', { text: String(p.models) }))
    }
    if (signedIn && p.enabled && p.registered && p.availableAt) {
      dl.append(el('dt', { text: t('catalogAt') }), el('dd', { text: fmtTime(p.availableAt) }))
    }
    if (dl.childElementCount) card.append(dl)
    if (p.needsRelayOrigin) card.append(el('div', { class: 'account-error provider-error', text: t('relayOriginNeeded') }))
    if (p.enabled) {
      if (snap.codebuddy?.available === false) card.append(el('p', { class: 'hint', text: t('codebuddyUnavailable') }))
      else if (!signedIn) card.append(el('p', { class: 'hint', text: t('modelLoginFirst') }))
      else if (p.available?.length) {
        if (p.catalogStale) card.append(el('p', { class: 'hint provider-stale-hint', text: t('modelCatalogStaleHint') }))
        card.append(el('div', { class: 'mp-slot', 'data-site': siteId }, renderModelPicker(siteId, p)))
      } else {
        const failed = p.placeholder === 'error' || p.lastError
        card.append(el('p', { class: failed ? 'account-error' : 'hint', text: t(failed ? 'modelCatalogErrorHint' : 'modelCatalogEmpty') }))
      }
    }
    catalogs.append(card)
  }
  kids.unshift(el('div', { class: 'note' }, el('p', { text: fwd.running ? t('relayRunning', { origin }) : t('relayStopped') })))
  kids.push(el('div', { class: 'note' }, el('p', { text: t('codebuddyRequests') })))
  panel.replaceChildren.apply(panel, kids)
}

// ---- render: settings ------------------------------------------------------

function renderProviderSettings() {
  const enabled = state.providerDraft ?? (state.snap.settings?.registerProviders !== false)
  const saving = !!state.draftRequests['prefs.save']
  const edit = value => { state.providerDraft = value; render() }
  const save = () => {
    postDraft({ type: 'prefs.save', scope: 'models', prefs: { registerProviders: enabled } }, enabled)
    render()
  }
  return el('div', { class: 'card pref-card' },
    el('div', { class: 'pref-row' },
      el('div', { class: 'pref-text' },
        el('div', { class: 'pref-title', text: t('setRegisterProviders') }),
        el('div', { class: 'pref-desc', text: t('setRegisterProvidersDesc') })),
      el('button', { class: 'switch', type: 'button', role: 'switch',
        'aria-checked': String(enabled), 'aria-label': t('setRegisterProviders'), on: { click: () => edit(!enabled) } })),
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn primary', type: 'button', disabled: saving, on: { click: save } }, icon('check', 14), el('span', { text: t('saveSettings') })),
      el('button', { class: 'btn ghost', type: 'button', disabled: saving, text: t('resetDefaults'), on: { click: () => edit(true) } })))
}

function renderSettings(panel) {
  requestAccess(state.snap.access)
  panel.replaceChildren(...renderAccessSection(state.snap))
}

// ---- LAN access settings block (0.4.25; 0.4.26 fixed /workbuddy path + real LAN IP) ----

// Only the active Settings page needs the local addresses and access key.
function requestAccess(summary) {
  if (!summary || panelGate.isHidden()) return
  const stamp = JSON.stringify([summary.keyTail, summary.lanIp, summary.port, summary.enabled, summary.reverse?.active])
  if (state.accessRequested === stamp) return
  state.accessRequested = stamp
  post({ type: 'access.get' })
}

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
  const shownKey = state.accessKeyDirty ? state.accessKeyDraft : (state.accessShowKey && info?.key ? info.key : '')
  const keyInput = el('input', {
    class: 'input access-key-input',
    type: state.accessShowKey ? 'text' : 'password',
    value: shownKey,
    placeholder: info?.key ? '••••••••' : t('accessKeyPh'),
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
    el('span', { class: 'mono access-url', text: 'Authorization: Bearer ••••••••' }), copyBtn('auth', host, '', t('accessCopy') + ' ' + t('accessAuthHeader'), !info.key)))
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
  const names = { chat: 'Chat Completions', models: t('tabProvider'), responses: 'Responses', messages: 'Messages' }
  for (const row of rows) {
    if (!Object.hasOwn(names, row.id)) continue
    const label = names[row.id]
    table.append(el('div', { class: 'access-ep' + (row.fixed ? ' is-fixed' : ''), role: 'row', 'data-endpoint': row.id },
      el('span', { class: 'access-ep-method', text: row.method }),
      el('span', { class: 'access-ep-body' },
        el('span', { class: 'access-ep-label', text: label }),
        el('span', { class: 'mono access-ep-url', text: row.url || row.path })),
      copyBtn('endpoint', host, row.id, t('accessCopy') + ' ' + label, !row.url, row.fixed === true)))
  }
  kids.push(addresses, el('section', { class: 'card pref-card endpoint-card' }, hostRow, table))
  return kids
}

// ---- render: log -----------------------------------------------------------

function renderLog(panel) {
  const entries = state.snap.log || []
  const kids = []
  kids.push(
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title', text: t('logTitle') + ' · ' + entries.length }),
      el('button', {
        class: 'btn small ghost',
        type: 'button',
        disabled: state.clearingLog || !entries.length,
        on: {
          click: () => {
            state.clearingLog = true
            post({ type: 'log.clear' })
          },
        },
      }, el('span', { text: t('clearLog') })),
    ),
  )
  if (!entries.length) {
    kids.push(el('div', { class: 'note' }, el('p', { text: t('logEmpty') })))
  } else {
    const list = el('div', { class: 'log-list', role: 'list', tabindex: '0', 'aria-label': t('logTitle') })
    const levels = lang() === 'zh' ? { ok: '成功', error: '错误', warn: '警告', info: '信息' }
      : { ok: 'Success', error: 'Error', warn: 'Warning', info: 'Info' }
    for (const entry of entries) {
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
function liveService(row) {
  if (row.localCLI || row.site === 'codebuddy') return 'CodeBuddy'
  return row.site ? t(row.site === 'workbuddy-ai' ? 'liveIntl' : 'liveChina') : t('livePending')
}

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
  const site = liveService(row)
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
  if (!u || (!callsTotal && !(Number(u.total) > 0) && !accounts.length && !models.length)) {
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
  const route = (r) => [r.model || r.requestedModel || '—', liveService(r), r.accountName || '—'].join(' → ')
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
      cell('live-route', [row.accountName, liveService(row), new Date(row.startedAt).toLocaleTimeString(lang(), { hour12: false })].filter(Boolean).join(' · ')),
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
  const panels = { accounts: renderAccounts, usage: renderUsage, provider: renderProvider, settings: renderSettings, log: renderLog, live: renderLive }
  panels[state.tab](document.getElementById('panel-' + state.tab))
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
  if (dirty.durations && state.tab === 'live') updateLiveDurations()
  if (dirty.accounts && state.tab === 'accounts') renderAccounts(document.getElementById('panel-accounts'))
  if (dirty.usage && state.tab === 'usage') renderUsage(document.getElementById('panel-usage'))
  if (dirty.live && state.tab === 'live') renderLive(document.getElementById('panel-live'))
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
        if (state.tab === 'live') {
          if (hidden) panelGate.markRefresh()
          markPanelDirty([sameRows ? 'durations' : 'live'])
        } else if (state.tab === 'accounts' && creditsChanged) markPanelDirty(['accounts'])
        else if (state.tab === 'usage' && usageChanged) markPanelDirty(['usage'])
      }
      break
    }
    case 'snapshot': {
      state.snap = msg.data
      syncLogin(state.snap)
      if (!state.snap.accounts.some(a => a.id === state.removing)) state.removing = ''
      if (!state.snap.accounts.some(a => a.id === state.confirmRemove)) state.confirmRemove = ''
      state.liveRevision = null
      finishDraft(msg)
      state.refreshingSite = ''
      const lim = msg.data && msg.data.settings ? msg.data.settings.liveLimit : undefined
      if (!state.liveLimitDirty && lim !== undefined) state.liveLimitDraft = String(lim)
      state.togglingRouting.clear()
      state.clearingLog = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!state.routingDirty) state.routingDraft = null
      markPanelDirty(['full'])
      break
    }
    case 'access': {
      state.access = state.tab === 'settings' ? msg.data : null
      finishDraft(msg)
      if (!state.draftRequests['access.save']) state.accessBusy = false
      markPanelDirty(['full'])
      break
    }
    case 'toast': {
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!hidden) showToast(msg.message, msg.tone === 'ok' ? 'ok' : msg.tone === 'error' ? 'error' : '')
      break
    }
    case 'error': {
      const loginReply = !msg.saved && state.login && !msg.requestId && !state.togglingRouting.size && !state.refreshingSite && !state.savingModels
      const signingIn = msg.saved === 'codebuddy.login' || loginReply
      if (msg.saved === 'codebuddy.cancel' || (loginReply && state.login.cancelling)) {
        if (state.login) state.login.cancelling = false
        state.loginError = 'codebuddyCancelError'
      } else if (signingIn) {
        state.login = null
        state.loginError = 'codebuddyLoginError'
      }
      state.removing = ''
      for (const [type, req] of Object.entries(state.draftRequests)) {
        if (req.id === msg.requestId) delete state.draftRequests[type]
      }
      state.refreshingSite = ''
      state.togglingRouting.clear()
      state.clearingLog = false
      state.savingModels = false
      if (!state.draftRequests['access.save']) state.accessBusy = false
      if (!hidden && !signingIn && msg.saved !== 'codebuddy.cancel') showToast(msg.message || t('requestFailed'), 'error')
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
  if (!PANEL_TABS.includes(tab)) tab = 'accounts'
  state.confirmRemove = ''
  if (state.tab === 'settings' && tab !== 'settings') {
    document.getElementById('panel-settings').replaceChildren()
    state.access = null
    state.accessRequested = ''
    state.accessShowKey = false
  }
  state.tab = tab
  if (!state.snap) { renderBoot(); return }
  if (tab === 'live') panelGate.requestLivePoll()
  render()
  const nav = document.getElementById('tabs'), button = document.getElementById('tab-' + tab)
  if (button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = button.offsetLeft + button.offsetWidth - nav.clientWidth + 12
  else if (button.offsetLeft < nav.scrollLeft) nav.scrollLeft = button.offsetLeft
}

for (const name of PANEL_TABS) {
  document.getElementById('tab-' + name).addEventListener('click', () => switchTab(name))
}

document.getElementById('refresh-btn').addEventListener('click', () => {
  state.loginError = ''
  state.accessRequested = ''
  post({ type: state.snap ? 'snapshot' : 'hello' })
})

// The static shell may still include the old tab. It has no listener.
for (const id of ['tab-tasks', 'panel-tasks']) {
  const node = document.getElementById(id)
  if (node) node.hidden = true
}
function openPanel() {
  applyPanelTheme()
  state.themeDirty = false
  renderBoot()
  post({ type: 'hello' })
}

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
    return
  }
  startLivePollTimer()
  if (!state.snap) { openPanel(); return }
  if (state.themeDirty) { state.themeDirty = false; applyPanelTheme() }
  panelGate.onVisible()
  if (state.tab === 'accounts') post({ type: 'snapshot' })
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', onPanelVisibilityChange)
}
if (!panelGate.isHidden()) {
  openPanel()
  startLivePollTimer()
}
