// Local preview of the panel with demo data and a stand-in kettu page API.
// For development only: node scripts/preview.mjs  →  http://127.0.0.1:4183
import './build.mjs'
import { loadCodeBuddy, makeAccount, cliSnapshot, assertLocalOnly } from '../test/helpers.mjs'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const uiDir = join(root, 'sh.kettu', 'ui')
const port = Number(process.env.PORT || 4183)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
const themes = JSON.parse(readFileSync(join(root, 'scripts', 'theme-tokens.json'), 'utf8'))
const demoModels = JSON.parse(readFileSync(join(root, 'scripts', 'demo-models.json'), 'utf8'))
const demoSelected = ['deepseek-v4.1-flash', 'kimi-k3.1-pro', 'minimax-m4']

// Build the public snapshot using the same in-memory Kettu and CLI doubles as
// the offline tests. This server never reads an installation or starts a CLI.
const now = Date.now()
const accounts = ['Demo Alpha','Demo Beta','Demo Gamma'].map((name,i)=>makeAccount({
  id:'demo-'+i,uid:'demo-synthetic-'+i,name,site:'workbuddy',source:'codebuddy',access:'',refresh:'',
}))
const live = Array.from({length:32},(_,i)=>{
  const owner=accounts[i%2], model=demoSelected[i%3], tools=i%3===1?0:24
  const startedAt=now-8000-i*84000, durationMs=1200+i*270
  const prompt=2100+i*137, completion=300+i*53
  const failed=i===4
  return {id:'demo-turn-'+i,model,requestedModel:model,site:owner.site,accountId:owner.id,accountName:owner.name,
    startedAt,endedAt:startedAt+durationMs,durationMs,tPreparedMs:124,tOpenMs:217,tFirstByteMs:802,tEndMs:durationMs,
    status:failed?429:200,state:failed?'failed':'done',stage:failed?'open':'complete',error:failed?'Rate limit':'',
    path:'/v1/cn/chat/completions',source:'http',kind:'chat',localCLI:true,cliOnly:true,stream:true,messages:6+i,tools,
    context:{system:320,tools:tools*100,conversation:prompt,toolResults:40,total:prompt+360+tools*100,estimated:true,messageCount:6+i,toolCount:tools},
    routing:{mode:'smart',reason:i%3?'same-session':'cli-only',candidates:2,skips:[],attempts:[{account:owner.name,status:failed?429:200,reason:failed?'rate-limit':'accepted',durationMs}]},
    ...(failed?{}:{credits:(i%7+1)/10,creditSource:'upstream',usage:{prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,cached_tokens:1010}})}
})
const p = loadCodeBuddy({
  accounts:accounts.slice(0,2),
  prefs:{registerProviders:true,models:{workbuddy:demoSelected}},
  settings:{relay_origin:'http://127.0.0.1:57675'},listener:{url:'http://127.0.0.1:57675/demo-path'},
  models:demoModels.map((m,i)=>({id:m.id,name:m.name,credits:String(m.rate),maxInputTokens:m.contextWindow,
    maxOutputTokens:m.maxOutputTokens,supportsImages:i%2===0,supportsToolCall:i!==4,supportsReasoning:m.reasoning})),
  cli:{info:{hostname:'Demo PC',primary:'192.168.1.20',lanIps:[{ip:'192.168.1.20'},{ip:'10.0.0.20'}]}},
  storage:{'forward-live':live,'account-index':accounts.map(a=>a.id),'account:demo-2':accounts[2],
    log:[{at:now-20000,level:'info',text:'Demo Alpha · CodeBuddy'},{at:now-50000,level:'info',text:'Demo Beta · CodeBuddy'}]},
})
await p.waitFor(()=>p.providers.has('cn'))
const snapshot=await cliSnapshot(p)
const usage=await p.sendFromPanel({type:'usage.poll'},m=>m.type==='usage')
const {data:access}=await p.sendFromPanel({type:'access.get'},m=>m.type==='access')
assertLocalOnly(p)

function installPreview(snapshot, usage, access, themes) {
  const params = new URLSearchParams(location.search)
  const mode = params.get('theme') === 'dark' ? 'dark' : 'light'
  const locale = params.get('lang') === 'en' ? 'en' : 'zh-CN'
  const en = locale === 'en'
  document.documentElement.lang = locale
  document.title = 'CodeBuddy · ' + (en ? 'Preview' : '合成预览')
  for (const [k,v] of Object.entries(themes[mode])) document.documentElement.style.setProperty(k,v)
  const ready = { status:'ready', enabled:true }
  const listeners = []
  const provider = snapshot.providers.workbuddy
  const sample = snapshot.accounts[0]
  if (params.get('cli') === 'off') snapshot.codebuddy.available=false
  if (params.get('cli') === 'multi') snapshot.accounts=snapshot.accounts.slice(0,2)
  if (params.get('empty') === '1') {
    snapshot.accounts=[]
    snapshot.live=[]
    snapshot.usage=null
    snapshot.creditUsage=usage.creditUsage={total:0,count:0}
    Object.assign(usage,{accounts:[],rows:[],byModel:[],byAccount:[],byKind:[],hourly:[],hourlyRows:0,live:{running:0,done:0,failed:0,tokens:{total:0}}})
  }
  if (params.get('confirm') === '0') Object.assign(provider,{registered:false,needsRelayOrigin:true})
  if (params.get('pending') === '1') snapshot.codebuddy.pending=true
  let sequence=0, keySequence=0
  window.__sent=[]
  window.kettu={
    view:location.pathname.includes('live-usage')?'live-usage':'panel',params:{},locale,theme:{mode,tokens:themes[mode]},
    onLocale(){},onTheme(){},onMessage(fn){listeners.push(fn)},
    postMessage(message){
      const {type,requestId,id}=message
      window.__sent.push({type})
      const emit=msg=>{
        const reply=structuredClone({requestId,...msg})
        setTimeout(()=>listeners.forEach(fn=>fn(reply)),40)
      }
      const snap=saved=>emit({type:'snapshot',saved,data:snapshot})
      const account=snapshot.accounts.find(a=>a.id===id)
      if(type==='usage.poll') return emit(usage)
      if(type==='hello'){
        snap()
        const tab=params.get('tab')
        if(tab) setTimeout(()=>document.getElementById('tab-'+tab)?.click(),130)
        return
      }
      if(type==='codebuddy.login'){
        const seq=++sequence
        snapshot.codebuddy.pending=true
        if(account) account.codebuddy={status:'pending',enabled:false}
        snap()
        setTimeout(()=>{
          if(seq!==sequence)return
          snapshot.codebuddy.pending=false
          if(params.get('fail')==='1'){
            if(account)account.codebuddy={status:'login',enabled:false}
            emit({type:'error',saved:type,message:en?'Demo approval failed':'模拟授权失败'})
          }else if(account)Object.assign(account,{codebuddy:ready,expired:false})
          else snapshot.accounts.push({...sample,id:'demo-new-'+seq,name:'Demo '+(snapshot.accounts.length+1),codebuddy:ready,modelLimits:[]})
          snap(type)
        },1800)
        return
      }
      if(type==='codebuddy.cancel'){
        sequence++
        snapshot.codebuddy.pending=false
        for(const a of snapshot.accounts)if(a.codebuddy.status==='pending')a.codebuddy={status:'login',enabled:false}
      }
      if(type==='account.remove')snapshot.accounts=snapshot.accounts.filter(a=>a.id!==id)
      if(type==='account.toggle' && account)account.routingEnabled=message.enabled
      if(type==='routing.save')snapshot.settings.routing=message.routing
      if(type==='statusbar.pin')snapshot.settings.statusbarPin=message.enabled
      if(type==='log.clear')snapshot.log=[]
      if(type==='prefs.save')Object.assign(snapshot.settings,message.prefs)
      if(type==='models.save'){
        provider.selected=message.ids
        provider.models=message.ids?.length??provider.available.length
        provider.placeholder=provider.models?'':'no-model'
      }
      if(type.startsWith('live.')){
        if(type==='live.clear')snapshot.live=[]
        if(type==='live.limit')snapshot.liveLimit=message.limit
        return emit({type:'live',saved:type,rows:snapshot.live,liveLimit:snapshot.liveLimit,usage:snapshot.usage,creditUsage:snapshot.creditUsage})
      }
      if(type==='access.copy')return emit({type:'toast',tone:'ok',message:en?'Demo only':'仅供预览'})
      if(type.startsWith('access.')){
        if(type==='access.save'){
          if(message.key)access.key=message.key
          if(message.lanIp!==undefined)access.lanIp=message.lanIp
          if(message.lan!==undefined)access.enabled=message.lan
        }
        if(type==='access.regenerate')access.key='demo-preview-'+(++keySequence)
        access.fixed={ active:access.enabled, lan:access.enabled && access.lanIp ? 'http://' + access.lanIp + ':57675/health' : '' }
        access.keyTail=access.key.slice(-4)
        for(const k of ['keyTail','lanIp','enabled'])snapshot.access[k]=access[k]
        emit({type:'access',data:access,saved:type})
        if(type==='access.get')return
      }
      snap(type)
    },
  }
}
const fixture = JSON.stringify([snapshot,usage,access,themes]).replaceAll('<','\\u003c')
const stub = '<script>(' + installPreview.toString() + ')(...' + fixture + ')</script>'

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  let path = decodeURIComponent(url.pathname)
  if (path === '/') path = '/panel.html'
  const file = normalize(join(uiDir, path))
  if (!file.startsWith(uiDir)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  try {
    let body = readFileSync(file, 'utf8')
    if (path === '/panel.html' || path === '/live-usage.html') body = body.replace('<body>', '<body>' + stub)
    res.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`CodeBuddy panel preview: http://127.0.0.1:${port}/  (+ /live-usage.html for the session side panel view)`)
})
