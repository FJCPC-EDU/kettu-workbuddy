// kettu-workbuddy — task event shapes, client channels and task codes.
// Ported from magpie-workbuddy-plus events.mjs / skills.mjs (MIT), which follow
// workbuddy2api-hub, workbuddy2api-panel and WorkBuddy-Daily.

'use strict'

const WB_TASK_SPECS = {
  first_buddy: { kind: 'chat', name: '领取一只 Buddy', target: 1 },
  create_canvas: { kind: 'canvas', name: '创建设计任务', target: 1 },
  template_5: { kind: 'template', name: '模板创建任务', target: 5 },
  expert_5: { kind: 'expert', name: '使用专家助手', target: 5 },
  Expert_team_use_3: { kind: 'team', name: '使用专家团队', target: 3 },
  skill_1: { kind: 'skill', name: '体验技能', target: 1 },
  automation_1: { kind: 'automation', name: '创建自动化任务', target: 1 },
  playbook_prompt: { kind: 'playbook', name: '灵感案例使用', target: 1 },
  Expert_lighthouse: { kind: 'lighthouse', name: '轻量云专家使用', target: 1 },
  Hp_Appearance: { kind: 'skin', name: '应用主题外观', target: 1 },
  chat_5: { kind: 'chat', name: '发起 5 次对话', target: 5 },
  'Model_chat_GLM5.2': { kind: 'glmchat', name: '体验 GLM-5.2', target: 1 },
  black_cat: { kind: 'cat', night: true, name: '夜猫子任务 (23:00-08:00)', target: 3 },
  WorkBuddy_Valorant: { kind: 'expert', expert: ['ex_xQHHD1u5Jkua', '无畏契约拼豆专家'] },
  expert_use_maidehao: { kind: 'expert', expert: ['ex_GDl31WahyIH0', '中国电商运营专家'] },
  expert_use_douyinyin: { kind: 'expert', expert: ['ex_FbY5nlWTqDod', '抖音策略师'] },
  expert_use_shangjia_xuanchuan: { kind: 'expert', expert: ['ex_Weo3x2EZuSDm', '商家宣传页与海报设计师'] },
  expert_use_bowangwang: { kind: 'expert', expert: ['ex_WZY136wV5aMt', '直播电商教练'] },
  workstation_expert: { kind: 'expert', expert: ['WorkspaceBuilder', '工作台搭建师'] },
  RichMeow_Chat: { kind: 'deskchat', via: 'desktop', target: 1 },
  Buddy_App: { kind: 'buddyapp', via: 'desktop' },
  Buddy_App_QQ: { kind: 'buddyapp', via: 'desktop' },
  // Entering any Buddy app from "Discover apps" lights this one as well (same five-step chain).
  Buddy_APP_Click: { kind: 'buddyapp', via: 'desktop', name: '体验发现应用' },
  Library_read: { kind: 'library', via: 'web', target: 1 },
  skill_share: { kind: 'skillshare' },
  Sequential_Tasks_1: { kind: 'minichat', via: 'mp', target: 1, pace: 45000 },
  Sequential_Tasks_2: { kind: 'miniexpert', via: 'mp', target: 1 },
  Sequential_Tasks_3: { kind: 'minichat', via: 'mp', target: 5, pace: 45000 },
  Sequential_Tasks_4: { kind: 'miniautomation', via: 'mp', target: 1 },
  Sequential_Tasks_5: { kind: 'minimodel', via: 'mp', target: 1, pace: 45000 },
  Sequential_Tasks_6: { kind: 'minichat', via: 'mp', target: 10, pace: 45000 },
  Sequential_Tasks_7: { kind: 'deskplaybook', via: 'desktop' },
  school_season: { kind: 'minichat', via: 'mp', target: 1, pace: 45000, name: '校园日活动' },
}

// Tasks a person has to do: neither listed nor counted.
const WB_UNREACHABLE = ['wb_wechat_oa_subscribe_task', 'Expert_Philanthropy']

const WB_MINI_PROGRAM = { 'X-Client-Platform': 'miniprogram' }
const WB_EXPERT_ID = /^ex_[A-Za-z0-9]{6,64}$/

// Experts and teams are de-duplicated by (eventCode, id): every unit of expert_5 / team use
// needs a different real id or the upstream never moves progress (workbuddy2api-hub
// EXPERT_ID_POOL / TEAM_ID_POOL; the 4th expert's id had a wrong last letter before 0.4.27).
const WB_EXPERTS = [
  ['ex_PZw8Gu81HfN4', '运维工程师'],
  ['ex_ROsDtJbzADFV', '产品经理'],
  ['ex_SMUnl0nJbPix', 'UI设计师'],
  ['ex_ZTR062oVBOCW', '数据分析师'],
  ['ex_a3sSSFBy8qaC', '后端架构师'],
  ['ex_aG1kvKbq8lPx', '文案策划'],
  ['ex_al1vxtUOYQ10', '测试专家'],
  ['ex_cZfiyuET9UQP', '安全顾问'],
  ['ex_eggOvQuVP0hq', '算法工程师'],
  ['ex_hSwsQjkSKnkX', '前端工程师'],
  ['ex_mMbwwmFA9n9P', '项目管理专家'],
  ['ex_uAQE5POfk7Zh', '增长运营专家'],
  ['ex_uZzSAScSy7FZ', '行业研究员'],
  ['ex_LHywGrZOtG7G', '数据分析师'],
  ['ex_NX5C8GBciVed', '测试架构师'],
  ['ex_DdCsaoq4AtcO', '云端运维专家'],
  ['ex_KzqKQguubrNQ', '内容创作专家'],
  ['ex_2cvvUZQhDyeJ', '腾讯轻量云专家'],
]
const WB_TEAMS = [
  ['CloudOpsTeam', '运维专家团队'],
  ['CloudContentTeam', '内容专家团队'],
  ['CloudDevTeam', '研发专家团队'],
  ['ProductStrategyTeam', '产品战略团队'],
  ['MarketingCampaignTeam', '营销活动团队'],
  ['SalesBattleTeam', '销售作战团队'],
  ['DesignEngineTeam', '设计引擎团队'],
  ['HrOperationsTeam', '人力运营团队'],
]

/** Reads an expert id from a task's jump_url or expert_use_<slug> code. */
function wbDynamicExpert(task) {
  const jump = String((task && task.jump_url) || '')
  if (jump) {
    const deeplink = /[?&]deeplink=([^&#]+)/.exec(jump)
    const inner = deeplink ? decodeURIComponent(deeplink[1]) : ''
    const source = inner || jump
    const m = /[?&]expertId=([^&#]+)/.exec(source)
    const id = m ? decodeURIComponent(m[1]) : ''
    if (WB_EXPERT_ID.test(id)) return [id, String((task && (task.title || task.name)) || '专家')]
  }
  const code = String((task && task.task_code) || '')
  if (code.indexOf('expert_use_') === 0) {
    const slug = code.slice('expert_use_'.length)
    const id = 'ex_' + slug
    if (WB_EXPERT_ID.test(id)) return [id, String((task && (task.title || task.name)) || slug)]
  }
  return null
}

function wbSpecFor(task) {
  if (task && WB_TASK_SPECS[task.task_code]) return WB_TASK_SPECS[task.task_code]
  const expert = wbDynamicExpert(task)
  return expert ? { kind: 'expert', expert: expert } : null
}

/** WorkBuddy AI's growth task list is a level ladder; read it in China's shape. */
function wbGrowthTasks(list) {
  return (Array.isArray(list) ? list : []).map((t) =>
    t && t.task_code !== undefined
      ? t
      : Object.assign({}, t, {
          task_code: t.code,
          title: t.title,
          intl: true,
          note: '按 WorkBuddy AI 客户端里的实际使用计入',
          accept_status:
            { completed: 'completed', claimable: 'completed', claimed: 'claimed' }[t.status] || 'accepted',
        }),
  )
}

async function wbUuid() {
  const h = await wbRandomHex(32)
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32)
}

async function wbHex32() {
  return await wbRandomHex(32)
}

/** A device id that stays the same for an account, as one machine would (sha256(salt:uid)). */
async function wbDevice(uid, salt, length) {
  const digest = await kettu.call('crypto.sha256', { data: String(salt) + ':' + String(uid) })
  return String(digest && digest.hex ? digest.hex : '').slice(0, length || 36)
}

/**
 * Where a kind of client reports and what it says about itself:
 * { base, headers, stamp } (events.mjs channel()).
 */
async function wbChannel(via, account, salt) {
  const a = account || {}
  const now = Date.now()
  const name = account && account.name ? account.name : ''
  const uid = a.uid || ''
  const auth = { Authorization: 'Bearer ' + (a.access || ''), 'X-User-Id': uid }
  const node = Object.assign({}, auth, {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json;charset=UTF-8',
    'X-Product': 'SaaS',
    'X-Request-ID': await wbHex32(),
  })
  if (via === 'desktop') {
    return {
      base: 'https://copilot.tencent.com',
      headers: Object.assign({}, node, {
        'User-Agent': 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0',
        'X-Domain': 'copilot.tencent.com',
      }),
      stamp: {
        timezone: 'Asia/Shanghai',
        reportDelay: 2000,
        userId: uid,
        username: name,
        userNickname: name,
        product: 'SaaS',
        releaseDate: 1793093056315,
        commit: 'd46924219e79332f49c37ccebf27292f87001b19',
        ideName: 'WorkBuddy',
        ideType: 'WorkBuddy',
        ideVersion: '5.13.2',
        machineId: await wbDevice(uid, salt, 36),
        sessionId: await wbDevice(uid, String(salt) + ':session', 36),
        extName: 'workbuddy-desktop',
        extVersion: '5.13.2',
        os: 'win32',
        arch: 'x64',
        osVersion: '10.0.28000',
        cpuModel: '11th Gen Intel(R) Core(TM) i5-11320H @ 3.20GHz',
        cpuCores: 8,
        memorySize: 16,
        timestamp: now,
        presentAt: now,
        qimei36: await wbDevice(uid, String(salt) + ':qimei', 36),
      },
    }
  }
  if (via === 'web') {
    const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
    return {
      base: 'https://www.workbuddy.cn',
      headers: Object.assign({}, node, { 'User-Agent': agent, 'X-Domain': 'www.workbuddy.cn' }),
      stamp: {
        timestamp: now,
        reportDelay: 0,
        os: 'Win32',
        arch: '',
        osVersion: '10.0',
        userAgent: agent,
        machineId: await wbDevice(uid, String(salt) + ':web', 36),
        userId: uid,
        userNickname: name,
        enterpriseId: a.enterpriseId || '',
      },
    }
  }
  if (via === 'mp') {
    const m = await wbDevice(uid, String(salt) + ':mp', 32)
    const h = m.padEnd(32, '0')
    return {
      base: 'https://www.codebuddy.cn',
      headers: Object.assign({}, auth, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Client-Product': 'workbuddy-mp',
        'X-Client-Version': '2.4.0',
        'X-Client-Platform': 'mp-weixin',
        'X-Platform': 'wechatmp',
      }),
      stamp: {
        timestamp: now,
        ideType: 'WorkBuddy_MP',
        ideVersion: '2.4.0',
        extName: 'workbuddy-mp',
        extVersion: '2.4.0',
        product: 'SaaS',
        ideName: 'wx_app_cloud',
        platform: 'mini_program',
        source: 'mini_program',
        os: 'windows',
        osVersion: '11',
        arch: 'x64',
        machineId: h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32),
        timezone: 'Asia/Shanghai',
        userId: uid,
        userNickname: name,
      },
    }
  }
  return null
}

/** The single event a non-composite task kind reports (events.mjs buildEvent). */
async function wbBuildEvent(uid, spec, index) {
  const timestamp = Date.now()
  const conversationId = await wbUuid()
  const requestId = await wbHex32()
  const base = { timestamp: timestamp, reportDelay: 0, userId: uid }
  const chat = Object.assign({ conversationId: conversationId, requestId: requestId }, base)
  const idx = index || 0
  switch (spec.kind) {
    case 'canvas':
      return Object.assign({}, chat, {
        eventCode: 'wbx_design_canvas_task_create',
        source: 'summon_keyword',
        isCustomModel: false,
        name: '',
        inputLength: 12,
        id: 'wbx-canvas-' + conversationId,
        cost: 0,
        isSuccessful: true,
      })
    case 'template':
      return Object.assign({}, chat, { eventCode: 'agent_task_created_with_template', isCustomModel: true, id: String(idx), name: '幻灯片' })
    case 'expert':
    case 'team':
    case 'lighthouse': {
      const pool = spec.kind === 'team' ? WB_TEAMS : WB_EXPERTS
      const picked = spec.expert || (spec.kind === 'lighthouse' ? ['ex_2cvvUZQhDyeJ', '腾讯轻量云专家'] : pool[idx % pool.length])
      const id = picked[0]
      const name = picked[1]
      return Object.assign({}, chat, {
        eventCode: 'expert_actual_use',
        mode: 'CLOUD',
        id: id,
        name: name,
        expertTitle: name,
        type: '02-Engineering',
        expertType: spec.kind === 'team' ? 'team' : 'agent',
        source: 'builtin',
        version: '1.0.2',
        cost: 0,
        characterCount: 12,
        messageId: requestId,
        requestModelId: 'deepseek-v4-flash',
        requestModelName: 'DeepSeek V4 Flash',
      })
    }
    case 'skill':
      return Object.assign({}, base, { eventCode: 'skill_info', skillId: 'skill_2096525080079265792', name: 'pptx' })
    case 'automation':
      return Object.assign({}, chat, {
        eventCode: 'automated_task_create_suc',
        name: '每周工作整理',
        type: 'cron',
        source: 'manually',
        modelId: 'deepseek-v4-flash',
        modelIsThinking: false,
        schedule: { type: 'recurring', rrule: 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=9;BYMINUTE=0' },
        prompt: '每周五自动整理本周工作',
      })
    case 'playbook': {
      // playbook_prompt_send alone is not the criterion: the dialog's CTA click is reported
      // together with it (workbuddy2api-hub build_event("playbook")).
      const cta = Object.assign({}, chat, { eventCode: 'playbook_cta_click', timestamp: timestamp, reportDelay: 0, id: 'worker-ledger-freedom-dashboard', name: '打工人小账本', type: 'document', categoryId: '', categoryName: '', source: 'discover', position: 0, messageId: requestId })
      const send = Object.assign({}, chat, { eventCode: 'playbook_prompt_send', timestamp: timestamp + 50, reportDelay: 0, id: 'worker-ledger-freedom-dashboard', name: '打工人小账本', type: 'document', categoryId: '', categoryName: '', promptLength: 30, isOfficial: 1, source: 'discover', messageId: requestId, skills: '', skillNames: '' })
      return [cta, send]
    }
    case 'skin':
      return Object.assign({}, base, {
        eventCode: 'appearance_skin_apply',
        action: 'apply',
        source: 'settings_close',
        id: 'theme-tkmw7j',
        vipLevel: 'free',
        series: 'craft',
        type: 'unknown',
        name: '和平精英激战金秋',
      })
    case 'chat':
    case 'glmchat':
    case 'cat': {
      const glm = spec.kind !== 'chat'
      const model = spec.model || (glm ? ['glm-5.2', 'GLM-5.2'] : ['deepseek-v4-flash', 'DeepSeek V4 Flash'])
      return Object.assign({}, chat, {
        eventCode: 'chat_request_send',
        mode: spec.kind === 'cat' ? 'night' : 'craft',
        inputLength: 12,
        requestModelId: model[0],
        requestModelName: model[1],
        isPlan: false,
        agentName: 'default',
        agentType: 'conversation',
      })
    }
    default:
      throw wbErr('未知事件类型：' + spec.kind)
  }
}

/** One unit of a task's progress as the events that make it up (events.mjs buildEvents). */
async function wbBuildEvents(account, spec, index) {
  const uid = account && account.uid ? account.uid : ''
  const idx = index || 0
  const conversationId = await wbUuid()
  const requestId = await wbHex32()
  const messageId = await wbHex32()
  const agent = { traceId: requestId, rootRequestId: requestId, parentConversationId: conversationId, agentName: 'cli', agentType: 'main' }
  const session = { 'codebuddy.session_id': conversationId, 'codebuddy.conversation_request_id': requestId }
  const tokens = { inputToken: 120, outputToken: 80, totalToken: 200, cachedTokens: 0, cachedWriteTokens: 0, cachedMissTokens: 0, isSuccessful: true, messageErrorCode: '', finishReason: 'stop' }
  const send = {
    inputLength: 24, isPlan: false, isAutoExecuteTerminal: false, isAutoModify: false, codebaseEnable: false, maxToken: 0, maxSteps: 500,
    temperature: 0, maxRetries: 0, mentionContexts: [], knowledgeId: [], knowledgeName: [], codebaseId: '', mentionContextCount: 0,
    command: '', recommendId: '', skillId: '', skillCount: 0, totalCount: 0,
  }
  const desktopChat = () => [
    {
      eventCode: 'agent_task_created', source: 'LOCAL', name: 'working', task_target: 'local', mode: 'craft',
      requestModelId: 'fast-model', requestModelName: 'fast-model', has_repo: false, repo_type: 'none', workspace_type: 'empty',
      has_connector: false, connector_types: [], has_mention: false, mention_types: [], has_template: false, action: '', template_name: '',
      has_expert: false, expert_id: '', expert_name: '', expert_industry_id: '', has_skill: false, skill_names: [],
      conversationId: conversationId, messageId: messageId, buddyId: '', buddyName: '',
    },
    Object.assign({ eventCode: 'chat_message_send', messageId: messageId + '-assistant', historyCount: 0, isContextTruncated: false, currentStepCount: 1 }, agent),
    Object.assign({ eventCode: 'chat_request_send' }, send, agent, session),
    Object.assign({ eventCode: 'chat_message_response', messageId: messageId + '-assistant', responseModelId: 'fast-model' }, tokens, {
      firstTokenAt: Date.now(), conversationId: conversationId,
    }, agent, session),
    Object.assign({ eventCode: 'chat_message_status', messageId: messageId + '-assistant', messageErrorCode: '0' }, agent),
    Object.assign({ eventCode: 'chat_request_response', mode: 'craft', toolCallCount: 0 }, tokens, { rootRequestId: requestId, parentConversationId: conversationId }),
  ]
  switch (spec.kind) {
    case 'expert':
    case 'team':
      // A fixed expert (WorkBuddy_Valorant / expert_use_* / workstation_expert) is one unit;
      // expert_5 / Expert_team_use_3 report one unit per call, cycling the real-id pools so
      // every unit uses a different expert/team id (upstream de-duplicates by id).
      if (spec.expert) return [await wbBuildEvent(uid, spec, idx)]
      {
        const pool = spec.kind === 'team' ? WB_TEAMS : WB_EXPERTS
        const picked = pool[idx % pool.length]
        return [{
          timestamp: Date.now(), reportDelay: 0, userId: uid, conversationId: conversationId, requestId: requestId,
          eventCode: 'expert_actual_use', mode: 'CLOUD', id: picked[0], name: picked[1], expertTitle: picked[1],
          type: '02-Engineering', expertType: spec.kind === 'team' ? 'team' : 'agent', source: 'builtin', version: '1.0.2',
          cost: 0, characterCount: 12, messageId: requestId, requestModelId: 'deepseek-v4-flash', requestModelName: 'DeepSeek V4 Flash',
        }]
      }
    case 'deskchat':
      // A desktop chat as a finished desktop client reports it: the six-event chain closing
      // with agent_task_completed (workbuddy2api-hub build_desktop_chat_events).
      return desktopChat().concat([
        Object.assign({ eventCode: 'agent_task_completed', conversationId: conversationId, messageId: messageId, status: 'success' }),
      ])
    case 'template': {
      // One real template creation group advances template_5 by one (hub _template_events):
      // agent_task_created + agent_task_created_with_template + template_used + playbook_prompt_send.
      const sceneId = String(idx)
      const sceneName = '幻灯片'
      return [
        { eventCode: 'agent_task_created', source: 'CLOUD', name: '', mode: 'craft', requestModelId: 'default', action: sceneId, has_template: true, template_id: sceneId, template_name: sceneName, requestId: requestId, conversationId: conversationId },
        { eventCode: 'agent_task_created_with_template', templateId: sceneId, templateName: sceneName, template_id: sceneId, mode: 'working', isCustomModel: true, id: sceneId, name: sceneName, requestId: requestId, conversationId: conversationId },
        { eventCode: 'template_used', template_id: sceneId, templateId: sceneId, templateName: sceneName, task_mode: 'working', id: sceneId, name: sceneName, source: 'growth-center', conversationId: conversationId },
        { eventCode: 'playbook_prompt_send', ext1: await wbUuid(), requestId: requestId, id: sceneId, name: sceneName, type: 'other', promptLength: 30, isOfficial: 1, source: 'growth-center', conversationId: conversationId },
      ]
    }
    case 'deskplaybook':
      return desktopChat().concat([
        Object.assign({}, { id: '01-ProductDesign', name: '产品设计', type: 'document', categoryId: '', categoryName: '' }, { eventCode: 'playbook_cta_click', source: 'discover', position: 0, conversationId: conversationId, requestId: requestId, messageId: messageId }),
        Object.assign({}, { id: '01-ProductDesign', name: '产品设计', type: 'document', categoryId: '', categoryName: '' }, { eventCode: 'playbook_prompt_send', source: 'discover', promptLength: 30, isOfficial: 1, conversationId: conversationId, requestId: requestId, messageId: messageId, skills: '', skillNames: '' }),
      ])
    case 'buddyapp': {
      const app = { mode: 'LOCAL', buddyId: 'cb_y5Dy46tPQGGWtueMxXbe', buddyName: '企鹅教师助手' }
      const element = { elementId: app.buddyId, elementName: app.buddyName }
      return [
        Object.assign({ eventCode: 'buddyapp_discover_click' }, app),
        Object.assign({ eventCode: 'buddyapp_show' }, app, element, { position: 2 }),
        Object.assign({ eventCode: 'buddyapp_enter_click' }, app, element, { position: 2, isFirstPage: true }),
        Object.assign({ eventCode: 'buddyapp_auth_confirm_click' }, app, element),
        Object.assign({ eventCode: 'buddyapp_bindaccount_skip_click' }, app, element),
      ]
    }
    case 'library':
      return [{ eventCode: 'web_element_click', pageURL: 'https://www.workbuddy.cn/space/d/o0KWYeynteVv06UnAZqIFm', elementId: 'library_doc_intro_click', elementName: 'WorkBuddy资料库介绍' }]
    case 'minichat':
      return [Object.assign({ eventCode: 'chat_request_send' }, send, { inputLength: 14, traceId: requestId, rootRequestId: requestId, parentConversationId: conversationId, conversationId: conversationId, messageId: 'msg-' + requestId.slice(-8), agentName: 'mp', agentType: 'main' }, session)]
    case 'miniautomation':
      return [{ eventCode: 'automated_task_create_suc', mode: 'CLOUD', name: '每日读书提醒', source: 'manually', skills: '', skillCount: 0, scheduleType: 'daily' }]
    case 'minimodel': {
      const events = await wbBuildEvents(account, Object.assign({}, spec, { kind: 'minichat' }), idx)
      return events.map((event) => Object.assign({}, event, { requestModelId: 'glm-5.2', requestModelName: 'GLM-5.2' }))
    }
    case 'miniexpert': {
      const picked = WB_EXPERTS[idx % WB_EXPERTS.length]
      return [{ eventCode: 'expert_actual_use', reportDelay: 0, extVersion: '2.2.8', source: 'mini_program', id: picked[0], name: picked[0], expertTitle: picked[1], type: 'send_message', characterCount: 12, expertType: 'agent' }]
    }
    default: {
      // Kinds that report a group (playbook = cta click + prompt send) return an array here.
      const single = await wbBuildEvent(uid, spec, idx)
      return Array.isArray(single) ? single : [single]
    }
  }
}

/** Skill share: a real share channel must exist before the two success reports count (skills.mjs). */
const WB_SKILL_MARKET = 'https://www.codebuddy.cn'
const WB_SKILL_OPEN = 'https://open.workbuddy.cn'
const WB_SKILL_PREFERRED = 'skill_2097350077599879168'

function wbDisplayText(value) {
  if (typeof value === 'string') return value
  return value && typeof value === 'object' ? value.zh || value.en || '' : ''
}

async function wbCreateSkillShare(account, salt) {
  const desktop = await wbChannel('desktop', account, salt)
  const list = await wbRequest(account, 'POST', '/v2/operation-platform/market/skill/list', {
    base: WB_SKILL_MARKET,
    body: { page: 1, page_size: 20 },
    headers: Object.assign({}, desktop.headers),
  })
  const skills = (list && list.skills) || []
  const skill = skills.find((s) => String(s.skill_id || s.id || '') === WB_SKILL_PREFERRED) || skills[0]
  if (!skill) throw wbErr('技能市场没有返回可分享的技能')
  const skillId = String(skill.skill_id || skill.id || '').trim()
  const skillName = String(
    wbDisplayText(skill.display_name_zh) || wbDisplayText(skill.name) || wbDisplayText(skill.display_name_en) || '技能 ' + skillId.slice(-6),
  ).trim()
  if (!skillId) throw wbErr('技能市场返回的技能缺少 id')
  const data = await wbRequest(account, 'POST', '/api/v2/open-platform/asset-shares/c2c/channels', {
    base: WB_SKILL_OPEN,
    headers: Object.assign({}, desktop.headers),
    body: {
      asset_kind: 'skill',
      asset_source: 'market',
      asset_ref: JSON.stringify({ asset_id: skillId }),
      ways: ['link', 'wxacode', 'wxapath'],
      extra: {
        name: skillName,
        description: String(skill.description_zh || skill.description || '').slice(0, 60),
        shareKey: skillId,
        marketplaceSource: 'builtin-market',
      },
    },
  })
  const channelId = String((data && data.channel_id) || '').trim()
  const shareCode = String((data && data.share_code) || '').trim()
  const link = Array.isArray(data && data.ways) && data.ways.find((way) => way && way.share_way === 'link' && typeof way.resource_ref === 'string' && way.resource_ref.trim())
  if (!channelId || !shareCode || !link) throw wbErr('分享渠道回执缺少渠道编号、分享码或链接')
  return { channelId: channelId, skillId: skillId, skillName: skillName }
}

// Operational activity ("campaign") tasks use their own /portal/activity/* contract on the
// mini-program host and are not part of the growth list (workbuddy2api-hub backend/wb_tasks.py
// CAMPAIGN_SPECS). Each task is reached through the mini-program's own page context (page.url /
// page.name); the App conversation task goes through copilot.tencent.com's cloud App session
// (magpie-workbuddy-plus campaign.mjs). Invite only counts when a friend really joins: manual.
const WB_CAMPAIGN_SPECS = [
  {
    code: 'campaign_starbucks_2026',
    label: '星巴克协作',
    page: { url: 'subpackages/secondary/starbucks-activity-428/index', name: 'starbucks_activity' },
    tasks: [
      { task: 'ai_chat', label: '与 AI 对话3次', kind: 'chat', times: 3, credit: 100 },
      { task: 'expert', label: '召唤专家并对话', kind: 'expert', credit: 100 },
      { task: 'app', label: '解锁 App 强大能力', kind: 'app', credit: 100 },
      { task: 'invite', label: '邀请好友', kind: 'invite', credit: 0 },
    ],
  },
  {
    code: 'campaign_reporter_2026',
    label: '记者节福利活动',
    page: { url: 'subpackages/journalist-benefit/index', name: 'journalist_benefit' },
    tasks: [
      { task: 'expert_chat', label: '体验「媒体工作助理」专家', kind: 'expert', expert_id: 'ex_NaiDbO06Adf3', expert_name: '媒体工作助理', credit: 50 },
      { task: 'skill_use', label: '体验「采访素材整理」技能', kind: 'skill', skill_id: 'skill_2117491159283752960', skill_name: 'interview-material-organizer', credit: 50 },
      // The criterion is the playbook's product-directory id, not a registry slug (hub CAMPAIGN_CASES).
      { task: 'desktop_same', label: '体验「内容发布排期」灵感', kind: 'desktop', case_id: 'content-calendar', credit: 100 },
    ],
  },
]

// What a desktop campaign criterion names: product id, display name, type, prompt length.
const WB_CAMPAIGN_CASES = {
  'content-calendar': { event_id: 'cnb-content-calendar', name: '内容发布排期表', type: 'table', prompt_length: 359 },
}

function wbSkillShareEvents(share) {
  return [
    {
      eventCode: 'skill_share_channel_action',
      skillId: share.skillId,
      skillName: share.skillName,
      skillType: 'market',
      skillSource: 'market',
      action: 'wechat',
      panelAction: 'success',
      panelType: 'mini_program_card',
      isSuccessful: true,
      cost: 0,
      id: share.channelId,
      actionAt: Date.now(),
      entry: 'skill_detail',
      status: 'safe',
      actionSuccessful: true,
    },
  ]
}
